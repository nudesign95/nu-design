import { NextResponse } from 'next/server';
import { createSupabaseAdminClient } from '@/app/lib/supabaseAdmin';
import { getPayPalAccessToken, getPayPalApiUrl } from '@/app/lib/paypalServer';

interface StoreProduct {
  id: string;
  name: string;
  price: number | string;
  category_season: string;
  file_url: string;
}

interface PayPalOrderResponse {
  id?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'El contenido de la solicitud no es válido.' }, { status: 400 });
  }

  if (!isRecord(body) || !Array.isArray(body.itemIds) || body.itemIds.length === 0) {
    return NextResponse.json({ error: 'Selecciona al menos un artículo.' }, { status: 400 });
  }

  if (body.itemIds.length > 50) {
    return NextResponse.json({ error: 'El pedido supera el límite de artículos permitido.' }, { status: 400 });
  }

  if (body.itemIds.some((id) => typeof id !== 'string' || id.length === 0)) {
    return NextResponse.json({ error: 'La lista de artículos no es válida.' }, { status: 400 });
  }

  const itemIds = body.itemIds as string[];
  if (new Set(itemIds).size !== itemIds.length) {
    return NextResponse.json({ error: 'La lista contiene artículos repetidos.' }, { status: 400 });
  }

  try {
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('store_items')
      .select('id, name, price, category_season, file_url')
      .in('id', itemIds);

    if (error) {
      console.error('Could not load products for PayPal order:', error.message);
      return NextResponse.json({ error: 'No se pudieron verificar los artículos.' }, { status: 500 });
    }

    const products = (data ?? []) as StoreProduct[];
    const productsById = new Map(products.map((product) => [String(product.id), product]));
    const orderedProducts = itemIds.map((id) => productsById.get(id));

    if (orderedProducts.some((product) => !product)) {
      return NextResponse.json({ error: 'Uno o más artículos ya no están disponibles.' }, { status: 400 });
    }

    const verifiedProducts = orderedProducts as StoreProduct[];
    if (
      verifiedProducts.some(
        (product) =>
          !product.file_url ||
          !Number.isFinite(Number(product.price)) ||
          Number(product.price) <= 0
      )
    ) {
      return NextResponse.json({ error: 'Uno o más artículos no están listos para la venta.' }, { status: 400 });
    }

    const totalDop = verifiedProducts.reduce((total, product) => total + Number(product.price), 0);
    const amountUsd = (totalDop / 60).toFixed(2);
    if (Number(amountUsd) <= 0) {
      return NextResponse.json({ error: 'El monto del pedido no es válido.' }, { status: 400 });
    }

    const accessToken = await getPayPalAccessToken();
    const paypalResponse = await fetch(`${getPayPalApiUrl()}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            amount: {
              currency_code: 'USD',
              value: amountUsd,
            },
            description: `NU-DESIGN Store - ${verifiedProducts.length} item(s)`,
          },
        ],
      }),
      cache: 'no-store',
    });

    const paypalPayload: unknown = await paypalResponse.json();
    const paypalOrder = isRecord(paypalPayload) ? (paypalPayload as PayPalOrderResponse) : null;

    if (!paypalResponse.ok || !paypalOrder?.id) {
      console.error('PayPal could not create the order.');
      return NextResponse.json({ error: 'PayPal no pudo iniciar el pago.' }, { status: 502 });
    }

    const { data: savedOrder, error: saveOrderError } = await supabase
      .from('orders')
      .insert({
        client_email: null,
        service_name: verifiedProducts.map((product) => product.name).join(', '),
        price_amount: Number(amountUsd),
        paypal_order_id: paypalOrder.id,
        status: 'pending',
        currency: 'USD',
      })
      .select('id')
      .single();

    if (saveOrderError || !savedOrder) {
      console.error('Could not save pending PayPal order:', saveOrderError?.message);
      return NextResponse.json({ error: 'No se pudo preparar el pedido.' }, { status: 500 });
    }

    const orderItems = verifiedProducts.map((product) => ({
      order_id: savedOrder.id,
      item_id: String(product.id),
      item_name: product.name,
      category_season: product.category_season,
      unit_price_dop: Number(product.price),
      file_path: product.file_url,
      quantity: 1,
    }));

    const { error: saveItemsError } = await supabase.from('order_items').insert(orderItems);
    if (saveItemsError) {
      console.error('Could not save PayPal order items:', saveItemsError.message);
      const { error: cleanupError } = await supabase
        .from('orders')
        .delete()
        .eq('id', savedOrder.id)
        .eq('status', 'pending');
      if (cleanupError) {
        console.error('Could not remove incomplete pending order:', cleanupError.message);
      }
      return NextResponse.json({ error: 'No se pudo preparar el detalle del pedido.' }, { status: 500 });
    }

    return NextResponse.json({ orderID: paypalOrder.id });
  } catch (error: unknown) {
    console.error('Error creating PayPal order:', error);
    const message = error instanceof Error ? error.message : 'Error interno del servidor.';
    const status = message.includes('credentials are not configured') ? 503 : 500;
    return NextResponse.json({ error: status === 503 ? 'Faltan credenciales privadas de PayPal o Supabase.' : 'No se pudo iniciar el pago.' }, { status });
  }
}
