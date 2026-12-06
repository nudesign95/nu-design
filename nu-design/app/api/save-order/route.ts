import { NextResponse } from 'next/server';
import { getPayPalAccessToken, getPayPalApiUrl } from '@/app/lib/paypalServer';
import { createSupabaseAdminClient } from '@/app/lib/supabaseAdmin';

interface PayPalCaptureDetails {
  orderId: string | null;
  status: string | null;
  captureId: string | null;
  amount: string | null;
  currency: string | null;
  payerEmail: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getCaptureDetails(payload: unknown): PayPalCaptureDetails {
  if (!isRecord(payload)) {
    return { orderId: null, status: null, captureId: null, amount: null, currency: null, payerEmail: null };
  }

  const purchaseUnits = Array.isArray(payload.purchase_units) ? payload.purchase_units : [];
  const purchaseUnit = isRecord(purchaseUnits[0]) ? purchaseUnits[0] : null;
  const payments = purchaseUnit && isRecord(purchaseUnit.payments) ? purchaseUnit.payments : null;
  const captures = payments && Array.isArray(payments.captures) ? payments.captures : [];
  const capture = isRecord(captures[0]) ? captures[0] : null;
  const amountSource = capture && isRecord(capture.amount)
    ? capture.amount
    : purchaseUnit && isRecord(purchaseUnit.amount)
      ? purchaseUnit.amount
      : null;
  const payer = isRecord(payload.payer) ? payload.payer : null;

  return {
    orderId: typeof payload.id === 'string' ? payload.id : null,
    status: typeof payload.status === 'string'
      ? payload.status
      : capture && typeof capture.status === 'string'
        ? capture.status
        : null,
    captureId: capture && typeof capture.id === 'string' ? capture.id : null,
    amount: amountSource && typeof amountSource.value === 'string' ? amountSource.value : null,
    currency: amountSource && typeof amountSource.currency_code === 'string'
      ? amountSource.currency_code
      : null,
    payerEmail: payer && typeof payer.email_address === 'string' ? payer.email_address : null,
  };
}

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'El contenido de la solicitud no es válido.' }, { status: 400 });
  }

  if (!isRecord(body) || typeof body.paypalOrderId !== 'string' || body.paypalOrderId.length === 0) {
    return NextResponse.json({ error: 'Falta el identificador de PayPal.' }, { status: 400 });
  }

  try {
    const supabase = createSupabaseAdminClient();
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('id, status, price_amount, currency, paypal_capture_id')
      .eq('paypal_order_id', body.paypalOrderId)
      .maybeSingle();

    if (orderError) {
      console.error('Could not load pending PayPal order:', orderError.message);
      return NextResponse.json({ error: 'No se pudo verificar el pedido.' }, { status: 500 });
    }

    if (!order) {
      return NextResponse.json({ error: 'El pedido de PayPal no está registrado.' }, { status: 404 });
    }

    if (order.status === 'completed' && order.paypal_capture_id) {
      return NextResponse.json({ success: true, paypalOrderId: body.paypalOrderId });
    }

    if (order.status !== 'pending') {
      return NextResponse.json({ error: 'El pedido no está pendiente de pago.' }, { status: 409 });
    }

    const { data: orderItems, error: orderItemsError } = await supabase
      .from('order_items')
      .select('id')
      .eq('order_id', order.id);

    if (orderItemsError || !orderItems?.length) {
      console.error('Could not load items for PayPal order:', orderItemsError?.message);
      return NextResponse.json({ error: 'El pedido no tiene artículos válidos.' }, { status: 409 });
    }

    const accessToken = await getPayPalAccessToken();
    const captureResponse = await fetch(
      `${getPayPalApiUrl()}/v2/checkout/orders/${encodeURIComponent(body.paypalOrderId)}/capture`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
        cache: 'no-store',
      }
    );

    let paypalPayload: unknown = await captureResponse.json();
    if (!captureResponse.ok) {
      const currentOrderResponse = await fetch(
        `${getPayPalApiUrl()}/v2/checkout/orders/${encodeURIComponent(body.paypalOrderId)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store',
        }
      );

      if (!currentOrderResponse.ok) {
        return NextResponse.json({ error: 'PayPal no pudo confirmar el pago.' }, { status: 502 });
      }
      paypalPayload = await currentOrderResponse.json();
    }

    const payment = getCaptureDetails(paypalPayload);
    const actualAmount = Number(payment.amount);
    const expectedAmount = Number(order.price_amount);

    if (
      payment.orderId !== body.paypalOrderId ||
      payment.status !== 'COMPLETED' ||
      !payment.captureId ||
      !Number.isFinite(actualAmount) ||
      Math.abs(actualAmount - expectedAmount) > 0.001 ||
      payment.currency !== order.currency
    ) {
      return NextResponse.json({ error: 'PayPal no confirmó un pago válido para este pedido.' }, { status: 409 });
    }

    const { data: updatedOrder, error: updateError } = await supabase
      .from('orders')
      .update({
        status: 'completed',
        paypal_capture_id: payment.captureId,
        client_email: payment.payerEmail,
      })
      .eq('id', order.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (updateError) {
      console.error('Could not mark PayPal order as completed:', updateError.message);
      return NextResponse.json({ error: 'El pago se confirmó, pero no se pudo actualizar el pedido.' }, { status: 500 });
    }

    if (!updatedOrder) {
      const { data: latestOrder, error: latestOrderError } = await supabase
        .from('orders')
        .select('status, paypal_capture_id')
        .eq('id', order.id)
        .maybeSingle();

      if (latestOrderError || latestOrder?.status !== 'completed' || !latestOrder.paypal_capture_id) {
        return NextResponse.json({ error: 'No se pudo finalizar el registro del pago.' }, { status: 409 });
      }
    }

    return NextResponse.json({ success: true, paypalOrderId: body.paypalOrderId });
  } catch (error: unknown) {
    console.error('Error verifying PayPal payment:', error);
    const message = error instanceof Error ? error.message : 'Error interno del servidor.';
    const status = message.includes('credentials are not configured') ? 503 : 500;
    return NextResponse.json({ error: status === 503 ? 'Faltan credenciales privadas de PayPal o Supabase.' : 'No se pudo verificar el pago.' }, { status });
  }
}
