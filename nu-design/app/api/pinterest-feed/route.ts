import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export async function GET() {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const { data: items, error } = await supabase.from('store_items').select('*');

  if (error || !items) {
    return new NextResponse('Error al cargar productos', { status: 500 });
  }

  const headers = ['id', 'title', 'description', 'link', 'image_link', 'price', 'availability'];
  const rows = items.map((item) => {
    const title = (item.name || '').replace(/"/g, '""');
    const desc = (item.description || '').replace(/"/g, '""');
    return [
      item.id,
      `"${title}"`,
      `"${desc}"`,
      `https://nudesign.agency/tienda`,
      item.preview_url,
      `${item.price.toFixed(2)} USD`,
      'in stock'
    ].join(',');
  });

  const csv = [headers.join(','), ...rows].join('\n');

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 's-maxage=3600, stale-while-revalidate',
    },
  });
}