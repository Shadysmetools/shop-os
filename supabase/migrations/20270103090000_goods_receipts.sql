-- T-PUR-2 (PRD 05): goods receipts. What really arrived from the supplier,
-- one record per delivery, with its lines. Only a receipt changes stock: each
-- line writes one "purchase" stock movement. The order's status follows from
-- its lines: everything arrived -> received, some -> partially received.
-- One function does all of it in one transaction (receive_purchase_order).

-- ---------------------------------------------------------------------------
-- 1. More than ordered may arrive now (the ticket: confirmed, with a note
--    saying why). The order still counts as received once every line has
--    at least what was ordered.
-- ---------------------------------------------------------------------------
alter table public.purchase_lines
  drop constraint purchase_lines_check;
alter table public.purchase_lines
  add constraint purchase_lines_qty_received_check check (qty_received >= 0);

-- ---------------------------------------------------------------------------
-- 2. The tables. A receipt's id comes from the browser, so sending the same
--    delivery twice (a lost answer) records it once.
-- ---------------------------------------------------------------------------
create table public.goods_receipts (
  id uuid primary key,
  shop_id uuid not null references public.shops (id) on delete cascade,
  po_id uuid not null,
  -- Why: required when more than ordered arrived.
  note text check (note is null or length(note) between 1 and 200),
  -- Who received it. created_by(_name): the shared name trigger fills it.
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, po_id)
    references public.purchase_orders (shop_id, id) on delete cascade
);
create index goods_receipts_po_idx on public.goods_receipts (po_id, created_at);

create table public.goods_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  receipt_id uuid not null,
  po_line_id uuid not null references public.purchase_lines (id) on delete cascade,
  product_id uuid not null,
  qty numeric(12, 3) not null check (qty > 0 and qty <> 'NaN'),
  -- What the supplier charged this time, which can differ from the order's
  -- (PRD 05 edge case). T-PUR-3 uses it for the product's cost.
  unit_cost bigint not null check (unit_cost >= 0),
  unique (receipt_id, product_id),
  foreign key (shop_id, receipt_id)
    references public.goods_receipts (shop_id, id) on delete cascade,
  foreign key (shop_id, product_id) references public.products (shop_id, id)
);
create index goods_receipt_lines_receipt_idx
  on public.goods_receipt_lines (receipt_id);

create trigger goods_receipts_name
  before insert on public.goods_receipts
  for each row execute function private.stock_movement_name();
comment on function private.stock_movement_name() is
  'Shared by stock_movements, contact_ledger, contact_notes, sales_documents, purchase_orders and goods_receipts: use only created_by and created_by_name here.';

-- Stock moved because of it: a receipt is never changed or deleted, not even
-- with the service role. Only with its whole shop.
create function private.keep_goods_receipt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.shops where id = old.shop_id) then
    raise exception 'purchase_locked' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke execute on function private.keep_goods_receipt() from public;
create trigger goods_receipts_keep
  before update or delete on public.goods_receipts
  for each row execute function private.keep_goods_receipt();
create trigger goods_receipt_lines_keep
  before update or delete on public.goods_receipt_lines
  for each row execute function private.keep_goods_receipt();

-- ---------------------------------------------------------------------------
-- 3. RLS: whoever may see the order (owner, manager) sees its receipts. Nobody
--    writes directly: receive_purchase_order does.
-- ---------------------------------------------------------------------------
alter table public.goods_receipts enable row level security;
alter table public.goods_receipt_lines enable row level security;
revoke all on public.goods_receipts, public.goods_receipt_lines
  from anon, authenticated;
grant select on public.goods_receipts, public.goods_receipt_lines
  to authenticated;

create policy goods_receipts_select_with_order on public.goods_receipts
  for select to authenticated
  using (
    exists (
      select 1 from public.purchase_orders o where o.id = goods_receipts.po_id
    )
  );
create policy goods_receipt_lines_select_with_receipt
  on public.goods_receipt_lines
  for select to authenticated
  using (
    exists (
      select 1 from public.goods_receipts r
      where r.id = goods_receipt_lines.receipt_id
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Receive a delivery: the receipt, its lines, the stock movements, what
--    arrived on each order line and the order's status, all or nothing.
--    p_lines: [{product_id, qty, unit_cost}] (cost in piastres).
-- ---------------------------------------------------------------------------
create function public.receive_purchase_order(
  p_shop_id uuid,
  p_id uuid,
  p_po_id uuid,
  p_lines jsonb,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po public.purchase_orders;
  v_note text := nullif(btrim(p_note), '');
  v_status text;
begin
  -- Owner or manager of this shop, else "not found". Locked: two deliveries
  -- saved at once can't both count the same rest.
  v_po := private.lock_purchase_order(p_shop_id, p_po_id);

  -- Sent again after a lost answer: it is already there.
  if exists (
    select 1 from public.goods_receipts
    where id = p_id and shop_id = p_shop_id and po_id = p_po_id
  ) then
    return;
  end if;

  if v_po.status not in ('sent', 'partially_received') then
    raise exception 'purchase_not_receivable' using errcode = 'P0001';
  end if;
  if p_id is null
    or (v_note is not null and length(v_note) > 200)
    or p_lines is null or jsonb_typeof(p_lines) <> 'array'
    or jsonb_array_length(p_lines) = 0
    or jsonb_array_length(p_lines) > 200
    or exists (
      select 1
      from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric, unit_cost bigint)
      where l.product_id is null
        or l.qty is null or l.qty = 'NaN' or l.qty <= 0 or l.qty > 999999999
        or l.qty <> round(l.qty, 3)
        or l.unit_cost is null or l.unit_cost < 0 or l.unit_cost > 1000000000000
    )
    or (
      select count(*) <> count(distinct l.product_id)
      from jsonb_to_recordset(p_lines) as l (product_id uuid)
    ) then
    raise exception 'purchase_lines_invalid' using errcode = '22023';
  end if;

  -- Only what was ordered on this order (extras: a stock adjustment).
  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as l (product_id uuid)
    left join public.purchase_lines pl
      on pl.po_id = p_po_id and pl.product_id = l.product_id
    where pl.id is null
  ) then
    raise exception 'purchase_product_not_found' using errcode = 'P0001';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
    join public.purchase_lines pl
      on pl.po_id = p_po_id and pl.product_id = l.product_id
    where pl.unit in ('piece', 'box') and l.qty <> trunc(l.qty)
  ) then
    raise exception 'purchase_whole_units_only' using errcode = '22023';
  end if;
  -- More than the rest of a line: only with a note saying why.
  if v_note is null and exists (
    select 1
    from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
    join public.purchase_lines pl
      on pl.po_id = p_po_id and pl.product_id = l.product_id
    where pl.qty_received + l.qty > pl.qty_ordered
  ) then
    raise exception 'purchase_note_required' using errcode = 'P0001';
  end if;

  begin
    insert into public.goods_receipts (id, shop_id, po_id, note, created_by)
    values (p_id, p_shop_id, p_po_id, v_note, auth.uid());
  exception when unique_violation then
    -- This id is another order's delivery.
    raise exception 'purchase_locked' using errcode = 'P0001';
  end;

  insert into public.goods_receipt_lines
    (shop_id, receipt_id, po_line_id, product_id, qty, unit_cost)
  select p_shop_id, p_id, pl.id, pl.product_id, l.qty, l.unit_cost
  from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric, unit_cost bigint)
  join public.purchase_lines pl
    on pl.po_id = p_po_id and pl.product_id = l.product_id
  order by pl.position;

  update public.purchase_lines pl
  set qty_received = pl.qty_received + l.qty
  from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
  where pl.po_id = p_po_id and pl.product_id = l.product_id;

  -- The one way stock goes up from a supplier (PRD 05 hint 1).
  insert into public.stock_movements
    (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
  select p_shop_id, pl.product_id, l.qty, 'purchase', 'purchase', p_id,
    auth.uid()
  from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
  join public.purchase_lines pl
    on pl.po_id = p_po_id and pl.product_id = l.product_id
  order by pl.position;

  -- The status follows from the lines, so the two never disagree.
  v_status := case
    when exists (
      select 1 from public.purchase_lines
      where po_id = p_po_id and qty_received < qty_ordered
    ) then 'partially_received'
    else 'received'
  end;
  if v_status <> v_po.status then
    update public.purchase_orders set status = v_status where id = p_po_id;
  end if;
end;
$$;
revoke execute on function public.receive_purchase_order(uuid, uuid, uuid, jsonb, text)
  from public, anon;
grant execute on function public.receive_purchase_order(uuid, uuid, uuid, jsonb, text)
  to authenticated;
