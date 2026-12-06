import { NextResponse } from 'next/server';
import { createSupabaseAdminClient } from '@/app/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'El contenido de la solicitud no es válido.' }, { status: 400 });
  }

  if (
    typeof body !== 'object' ||
    body === null ||
    !('orderId' in body) ||
    typeof body.orderId !== 'string' ||
    body.orderId.length === 0
  ) {
    return NextResponse.json({ error: 'Falta el identificador del pedido.' }, { status: 400 });
  }

  try {
    const supabase = createSupabaseAdminClient();
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('id')
      .eq('paypal_order_id', body.orderId)
      .eq('status', 'completed')
      .not('paypal_capture_id', 'is', null)
      .maybeSingle();

    if (orderError) {
      console.error('Could not verify completed order for download:', orderError.message);
      return NextResponse.json({ error: 'No se pudo verificar el pago.' }, { status: 500 });
    }

    if (!order) {
      return NextResponse.json({ error: 'No se encontró un pago completado para este pedido.' }, { status: 404 });
    }

    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select('item_id, item_name, file_path')
      .eq('order_id', order.id)
      .order('created_at', { ascending: true });

    if (itemsError || !items?.length) {
      console.error('Could not load paid order items:', itemsError?.message);
      return NextResponse.json({ error: 'No se encontraron artículos para este pedido.' }, { status: 404 });
    }

    const downloads = [];
    for (const item of items) {
      const { data: signedData, error: signError } = await supabase.storage
        .from('store-assets')
        .createSignedUrl(item.file_path, 86400, { download: item.item_name });

      if (signError || !signedData?.signedUrl) {
        console.error('Could not create signed download URL:', signError?.message);
        return NextResponse.json({ error: 'No se pudo preparar una descarga del pedido.' }, { status: 500 });
      }

      downloads.push({
        itemId: item.item_id,
        itemName: item.item_name,
        downloadUrl: signedData.signedUrl,
      });
    }

    return NextResponse.json({ success: true, downloads });
  } catch (error: unknown) {
    console.error('Error preparing paid order downloads:', error);
    return NextResponse.json({ error: 'No se pudo procesar la descarga.' }, { status: 500 });
  }
}
