alter table public.orders
  alter column client_email drop not null,
  add column if not exists currency text not null default 'USD',
  add column if not exists paypal_capture_id text;

create index if not exists orders_paypal_order_id_idx
  on public.orders (paypal_order_id);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  item_id text not null,
  item_name text not null,
  category_season text not null,
  unit_price_dop numeric not null check (unit_price_dop >= 0),
  file_path text not null,
  quantity integer not null default 1 check (quantity > 0),
  created_at timestamptz not null default now(),
  unique (order_id, item_id)
);

create index if not exists order_items_item_id_idx
  on public.order_items (item_id);

create index if not exists order_items_order_id_idx
  on public.order_items (order_id);

alter table public.order_items enable row level security;
