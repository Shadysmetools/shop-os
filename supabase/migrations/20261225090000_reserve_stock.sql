-- T-SAL-2: confirming an order holds its stock (decision D3, PRD 04).
--
--   available = on hand - reserved
--
-- Reserved = the quantities of the confirmed orders that aren't delivered yet.
-- Nothing moves on the shelf, so these are not stock movements: they live in
-- their own table. One rule, kept by the functions below: an order holds its
-- products exactly while its status is 'confirmed'.

create table public.stock_reservations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_id uuid not null,
  product_id uuid not null,
  qty numeric(12, 3) not null check (qty > 0 and qty <> 'NaN'),
  created_at timestamptz not null default now(),
  -- Null = still held. Set when the order is invoiced or cancelled.
  released_at timestamptz,
  foreign key (shop_id, order_id)
    references public.sales_documents (shop_id, id) on delete cascade,
  foreign key (shop_id, product_id) references public.products (shop_id, id)
);
-- An order can't hold the same product twice. (If its invoice is cancelled it
-- holds again, in a new row.) Also finds the rows to release.
create unique index stock_reservations_open_idx
  on public.stock_reservations (order_id, product_id)
  where released_at is null;
-- "How much of this product is held?"
create index stock_reservations_product_idx
  on public.stock_reservations (shop_id, product_id)
  where released_at is null;

-- If I may see the order, I may see what it holds (D4). Nobody writes
-- directly. How much is held in total is for everyone: stock_levels below.
alter table public.stock_reservations enable row level security;
revoke all on public.stock_reservations from anon, authenticated;
grant select on public.stock_reservations to authenticated;
create policy stock_reservations_select_with_order on public.stock_reservations
  for select to authenticated
  using (
    exists (
      select 1 from public.sales_documents d
      where d.id = stock_reservations.order_id
    )
  );

-- Orders confirmed before this ticket hold their stock from now on.
insert into public.stock_reservations (shop_id, order_id, product_id, qty)
select l.shop_id, l.document_id, l.product_id, l.qty
from public.sales_lines l
join public.sales_documents d on d.id = l.document_id
where d.type = 'order' and d.status = 'confirmed';

-- ---------------------------------------------------------------------------
-- stock_levels: on hand, reserved and available for a page of products, in
-- one query. Any member of the shop. Runs as its owner, because a cashier
-- can't read another seller's reservations but must know what is left to sell
-- (so it checks membership itself). Products of another shop are not returned.
-- It replaces stock_on_hand_many in the app; that one stays while code that
-- calls it is still running.
-- ---------------------------------------------------------------------------
create function public.stock_levels(p_shop_id uuid, p_product_ids uuid[])
returns table (
  product_id uuid, on_hand numeric, reserved numeric, available numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, m.qty, r.qty, m.qty - r.qty
  from public.products p
  cross join lateral (
    select coalesce(sum(s.qty), 0) as qty
    from public.stock_movements s
    where s.shop_id = p.shop_id and s.product_id = p.id
  ) m
  cross join lateral (
    select coalesce(sum(s.qty), 0) as qty
    from public.stock_reservations s
    where s.shop_id = p.shop_id and s.product_id = p.id
      and s.released_at is null
  ) r
  where p.shop_id = p_shop_id
    and p.id = any (p_product_ids)
    and private.is_member(p_shop_id);
$$;
revoke execute on function public.stock_levels(uuid, uuid[]) from public, anon;
grant execute on function public.stock_levels(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers, only for the functions below.
-- ---------------------------------------------------------------------------
create function private.hold_order_stock(p_order_id uuid)
returns void
language sql
set search_path = ''
as $$
  insert into public.stock_reservations (shop_id, order_id, product_id, qty)
  select shop_id, document_id, product_id, qty
  from public.sales_lines
  where document_id = p_order_id;
$$;

create function private.release_order_stock(p_order_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.stock_reservations
  set released_at = now()
  where order_id = p_order_id and released_at is null;
$$;

-- Stops with the first product there isn't enough of, and how many there are.
-- Lock the products first (lock_sale_products), or two can pass at once.
--   p_to_confirm true:  what other orders hold doesn't count.
--   p_to_confirm false: to deliver, the products must be on the shelf.
create function private.check_sale_stock(p_document_id uuid, p_to_confirm boolean)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_short record;
begin
  select l.product_id, m.qty - r.qty as available into v_short
  from public.sales_lines l
  cross join lateral (
    select coalesce(sum(s.qty), 0) as qty
    from public.stock_movements s
    where s.shop_id = l.shop_id and s.product_id = l.product_id
  ) m
  cross join lateral (
    select coalesce(sum(s.qty), 0) as qty
    from public.stock_reservations s
    where p_to_confirm
      and s.shop_id = l.shop_id and s.product_id = l.product_id
      and s.released_at is null
  ) r
  where l.document_id = p_document_id and m.qty - r.qty < l.qty
  order by l.position
  limit 1;
  if found then
    raise exception 'sale_not_enough_stock' using
      errcode = 'P0001',
      detail = json_build_object(
        'productId', v_short.product_id,
        -- Below 0 when held stock was lost or broken.
        'available', greatest(v_short.available, 0)
      )::text;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- confirm_quotation: now also checks what is available, and holds it. Same
-- lock as a sale: two people confirming the last piece wait for each other,
-- and the second one sees that it's gone.
-- ---------------------------------------------------------------------------
create or replace function public.confirm_quotation(p_shop_id uuid, p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_id);
  v_order uuid;
begin
  if v_doc.type <> 'quotation' or v_doc.status <> 'draft' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  perform private.lock_sale_products(p_shop_id, p_id);
  perform private.check_sale_stock(p_id, true);

  update public.sales_documents set status = 'converted' where id = p_id;
  v_order := private.copy_sale(v_doc, 'order', 'confirmed');
  perform private.hold_order_stock(v_order);
  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_sales_invoice: as before, and the order lets go of what it held. The
-- check is against the shelf only: the order holds its own quantities.
-- ---------------------------------------------------------------------------
create or replace function public.create_sales_invoice(p_shop_id uuid, p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_order_id);
  v_invoice uuid;
begin
  if v_doc.type <> 'order' or v_doc.status <> 'confirmed' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  perform private.lock_sale_products(p_shop_id, p_order_id);
  perform private.check_sale_stock(p_order_id, false);

  update public.sales_documents set status = 'invoiced' where id = p_order_id;
  perform private.release_order_stock(p_order_id);
  v_invoice := private.copy_sale(v_doc, 'invoice', 'posted');

  insert into public.stock_movements
    (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
  select shop_id, product_id, -qty, 'sale', 'sale', v_invoice, auth.uid()
  from public.sales_lines
  where document_id = v_invoice
  order by position;
  return v_invoice;
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_sale: as before. A cancelled order lets its stock go. A cancelled
-- invoice opens its order again, so the order holds again what came back.
-- SAL-4: an invoice that was paid must not be cancelled like this.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_sale(p_shop_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_id);
begin
  if not private.sales_move_allowed(v_doc.type, v_doc.status, 'cancelled') then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  if v_doc.type = 'invoice'
    and not private.has_role(p_shop_id, '{owner,manager}') then
    raise exception 'sale_manager_only' using errcode = '42501';
  end if;

  update public.sales_documents set status = 'cancelled' where id = p_id;
  if v_doc.type = 'order' then
    perform private.release_order_stock(p_id);
  elsif v_doc.type = 'invoice' then
    perform private.lock_sale_products(p_shop_id, p_id);
    insert into public.stock_movements
      (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
    select shop_id, product_id, qty, 'sale', 'sale', p_id, auth.uid()
    from public.sales_lines
    where document_id = p_id
    order by position;
    update public.sales_documents set status = 'confirmed'
    where id = v_doc.source_id;
    perform private.hold_order_stock(v_doc.source_id);
  end if;
end;
$$;
