import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createSupabaseAdminClient } from '@/app/lib/supabaseAdmin';

interface CompletedOrder {
  id: string;
  created_at: string;
}

interface OrderItem {
  order_id: string;
  item_id: string;
  category_season: string;
  unit_price_dop: number | string;
  quantity: number;
}

interface SalesSummary {
  lifetimeSalesCount: number;
  lifetimeRevenue: number;
  last24HoursSalesCount: number;
  last24HoursRevenue: number;
  last7DaysSalesCount: number;
  last7DaysRevenue: number;
  last30DaysRevenue: number;
  last365DaysSalesCount: number;
  last365DaysRevenue: number;
  salesByItem: Record<string, number>;
  salesByCategory: Record<string, number>;
}

const PAGE_SIZE = 1000;

export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.json({ error: 'La configuración de autenticación no está completa.' }, { status: 503 });
  }

  const cookieStore = await cookies();
  const authClient = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          cookieStore.set(name, value, options);
        });
      },
    },
  });

  const { data: userData, error: authError } = await authClient.auth.getUser();
  if (authError || !userData.user) {
    return NextResponse.json({ error: 'Debes iniciar sesión para consultar las ventas.' }, { status: 401 });
  }

  try {
    const supabase = createSupabaseAdminClient();
    const orders: CompletedOrder[] = [];

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('orders')
        .select('id, created_at')
        .eq('status', 'completed')
        .not('paypal_capture_id', 'is', null)
        .order('created_at', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        console.error('Could not load verified orders for sales summary:', error.message);
        return NextResponse.json({ error: 'No se pudieron cargar las ventas verificadas.' }, { status: 500 });
      }

      orders.push(...((data ?? []) as CompletedOrder[]));
      if (!data || data.length < PAGE_SIZE) break;
    }

    const orderDateById = new Map(orders.map((order) => [order.id, Date.parse(order.created_at)]));
    const orderIds = orders.map((order) => order.id);
    const orderItems: OrderItem[] = [];

    for (let index = 0; index < orderIds.length; index += PAGE_SIZE) {
      const orderIdBatch = orderIds.slice(index, index + PAGE_SIZE);
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await supabase
          .from('order_items')
          .select('order_id, item_id, category_season, unit_price_dop, quantity')
          .in('order_id', orderIdBatch)
          .order('id', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (error) {
          console.error('Could not load verified order lines for sales summary:', error.message);
          return NextResponse.json({ error: 'No se pudieron cargar los detalles de venta.' }, { status: 500 });
        }

        orderItems.push(...((data ?? []) as OrderItem[]));
        if (!data || data.length < PAGE_SIZE) break;
      }
    }

    const now = Date.now();
    const cutoffs = {
      last24Hours: now - 24 * 60 * 60 * 1000,
      last7Days: now - 7 * 24 * 60 * 60 * 1000,
      last30Days: now - 30 * 24 * 60 * 60 * 1000,
      last365Days: now - 365 * 24 * 60 * 60 * 1000,
    };
    const summary: SalesSummary = {
      lifetimeSalesCount: 0,
      lifetimeRevenue: 0,
      last24HoursSalesCount: 0,
      last24HoursRevenue: 0,
      last7DaysSalesCount: 0,
      last7DaysRevenue: 0,
      last30DaysRevenue: 0,
      last365DaysSalesCount: 0,
      last365DaysRevenue: 0,
      salesByItem: {},
      salesByCategory: {},
    };

    for (const item of orderItems) {
      const saleCount = Number(item.quantity);
      const unitPrice = Number(item.unit_price_dop);
      const soldAt = orderDateById.get(item.order_id);

      if (!Number.isFinite(saleCount) || !Number.isFinite(unitPrice) || soldAt === undefined) {
        console.error('An order item has invalid data for the sales summary.');
        return NextResponse.json({ error: 'Un detalle de venta tiene datos inválidos.' }, { status: 500 });
      }

      const revenue = saleCount * unitPrice;
      summary.lifetimeSalesCount += saleCount;
      summary.lifetimeRevenue += revenue;
      summary.salesByItem[item.item_id] = (summary.salesByItem[item.item_id] ?? 0) + saleCount;
      summary.salesByCategory[item.category_season] =
        (summary.salesByCategory[item.category_season] ?? 0) + saleCount;

      if (soldAt >= cutoffs.last24Hours) {
        summary.last24HoursSalesCount += saleCount;
        summary.last24HoursRevenue += revenue;
      }
      if (soldAt >= cutoffs.last7Days) {
        summary.last7DaysSalesCount += saleCount;
        summary.last7DaysRevenue += revenue;
      }
      if (soldAt >= cutoffs.last30Days) {
        summary.last30DaysRevenue += revenue;
      }
      if (soldAt >= cutoffs.last365Days) {
        summary.last365DaysSalesCount += saleCount;
        summary.last365DaysRevenue += revenue;
      }
    }

    return NextResponse.json(summary);
  } catch (error: unknown) {
    console.error('Error loading verified store sales:', error);
    return NextResponse.json({ error: 'No se pudieron cargar las ventas verificadas.' }, { status: 500 });
  }
}
