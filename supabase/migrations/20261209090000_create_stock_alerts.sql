-- T-INV-4: low-stock alerts (PRD 02, INV-7; ADR 0004 Observer).
--
-- A product is LOW when on hand <= its min stock AND min stock > 0 (min
-- stock 0 = "don't watch this product"). While it is low it has exactly one
-- open alert (resolved_at is null). When stock goes back above the minimum,
-- the alert is closed (resolved_at set); dropping again opens a new one.
--
-- The app's LowStockObserver (src/lib/stock/low-stock-observer.ts) listens
-- for "stock.changed" and calls sync_stock_alert(product). That function is
-- the only writer: it is safe to call any number of times, and the unique
-- index below stops duplicates even when two cashiers sell at once.

create table public.stock_alerts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  product_id uuid not null,
  -- On hand and the minimum when the alert opened ("4 left, minimum 5").
  level numeric(12, 3) not null,
  min_stock numeric(12, 3) not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (shop_id, product_id)
    references public.products (shop_id, id) on delete cascade
);

-- One open alert per product (PRD: "One open alert per product").
create unique index stock_alerts_one_open_idx
  on public.stock_alerts (shop_id, product_id)
  where resolved_at is null;

-- -------------------------------------------------------------------------
-- RLS: everyone in the shop reads (the low-stock list, the menu badge).
-- Nobody writes directly: only sync_stock_alert does.
-- -------------------------------------------------------------------------
alter table public.stock_alerts enable row level security;
revoke all on public.stock_alerts from anon, authenticated;
grant select on public.stock_alerts to authenticated;

create policy stock_alerts_select_if_member on public.stock_alerts
  for select to authenticated
  using (private.is_member(shop_id));

-- -------------------------------------------------------------------------
-- sync_stock_alert: make the product's alert match its stock right now.
-- Returns 'opened', 'resolved' or 'unchanged'. Any member may call it
-- (cashiers' sales change stock too); it only ever reflects the truth.
-- -------------------------------------------------------------------------
create function public.sync_stock_alert(p_product_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product record;
  v_on_hand numeric;
  v_rows int;
begin
  -- Lock the product, like adjust_stock: two syncs of the same product
  -- run one after the other.
  select id, shop_id, min_stock, is_active into v_product
  from public.products
  where id = p_product_id
  for update;

  -- Another shop's product looks exactly like one that doesn't exist.
  if not found or not private.is_member(v_product.shop_id) then
    raise exception 'stock_product_not_found' using errcode = 'PT404';
  end if;

  select coalesce(sum(qty), 0) into v_on_hand
  from public.stock_movements
  where shop_id = v_product.shop_id and product_id = p_product_id;

  -- Archived products are not watched: archiving closes the alert.
  if v_product.is_active
    and v_product.min_stock > 0
    and v_on_hand <= v_product.min_stock then
    insert into public.stock_alerts (shop_id, product_id, level, min_stock)
    values (v_product.shop_id, p_product_id, v_on_hand, v_product.min_stock)
    on conflict (shop_id, product_id) where resolved_at is null do nothing;
    get diagnostics v_rows = row_count;
    return case when v_rows > 0 then 'opened' else 'unchanged' end;
  end if;

  update public.stock_alerts
  set resolved_at = now()
  where shop_id = v_product.shop_id
    and product_id = p_product_id
    and resolved_at is null;
  get diagnostics v_rows = row_count;
  return case when v_rows > 0 then 'resolved' else 'unchanged' end;
end;
$$;

revoke execute on function public.sync_stock_alert(uuid) from public, anon;
grant execute on function public.sync_stock_alert(uuid) to authenticated;

-- Products that are already low today get their alert now.
insert into public.stock_alerts (shop_id, product_id, level, min_stock)
select p.shop_id, p.id, coalesce(s.on_hand, 0), p.min_stock
from public.products p
left join (
  select shop_id, product_id, sum(qty) as on_hand
  from public.stock_movements
  group by shop_id, product_id
) s on s.shop_id = p.shop_id and s.product_id = p.id
where p.is_active
  and p.min_stock > 0
  and coalesce(s.on_hand, 0) <= p.min_stock;
