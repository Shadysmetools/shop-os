-- T-PUR-3 (PRD 05, PUR-6): receiving goods updates the product's cost by
-- weighted average, in the same transaction as the stock, and every cost
-- change is kept with what caused it.
--
--   new cost = (on hand × old cost + qty in × cost in) / (on hand + qty in)
--   to the nearest piastre (half up). On hand 0 or less: the price paid.
--   Example: 10 at 50.00 + 10 at 60.00 → (500 + 600) / 20 = 55.00.
--
-- The app's WeightedAverageCosting (src/lib/purchasing/costing) is the same
-- rule; a database test checks they agree.

-- ---------------------------------------------------------------------------
-- 1. The rule, by costing method (a Strategy: only weighted average today).
--    Exact: quantities in thousandths, whole-number division, no rounding
--    of a long fraction.
-- ---------------------------------------------------------------------------
create function private.new_product_cost(
  p_method text,
  p_on_hand numeric,
  p_old_cost bigint,
  p_qty numeric,
  p_cost bigint
)
returns bigint
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_have numeric;
  v_come numeric;
begin
  if p_method is distinct from 'weighted_average' then
    raise exception 'costing_method_unknown' using errcode = '22023';
  end if;
  if p_on_hand <= 0 then
    return p_cost;
  end if;
  v_have := round(p_on_hand * 1000);
  v_come := round(p_qty * 1000);
  -- Half up: floor((2 × total + qty) / (2 × qty)), all of it >= 0.
  return div(
    2 * (v_have * p_old_cost + v_come * p_cost) + (v_have + v_come),
    2 * (v_have + v_come)
  );
end;
$$;
revoke execute on function private.new_product_cost(text, numeric, bigint, numeric, bigint)
  from public;

-- ---------------------------------------------------------------------------
-- 2. The history: one row per change of product_costs.cost_price.
-- ---------------------------------------------------------------------------
create table public.product_cost_changes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  product_id uuid not null,
  old_cost bigint not null,
  new_cost bigint not null,
  -- The delivery that caused it; null = by hand (the product form).
  receipt_id uuid,
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  -- The clock, not the transaction start: two changes in one transaction
  -- keep their order.
  created_at timestamptz not null default clock_timestamp(),
  foreign key (shop_id, product_id)
    references public.products (shop_id, id) on delete cascade,
  foreign key (shop_id, receipt_id)
    references public.goods_receipts (shop_id, id) on delete cascade
);
create index product_cost_changes_product_idx
  on public.product_cost_changes (shop_id, product_id, created_at);

create trigger product_cost_changes_name
  before insert on public.product_cost_changes
  for each row execute function private.stock_movement_name();
comment on function private.stock_movement_name() is
  'Shared by stock_movements, contact_ledger, contact_notes, sales_documents, purchase_orders, goods_receipts and product_cost_changes: use only created_by and created_by_name here.';

-- A record of the past: never changed or deleted. It goes only with its
-- shop or its product (cascade), and a deleted account only loses its link
-- (created_by → null; the name copied on the row stays).
create function private.keep_cost_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.shops where id = old.shop_id)
      or not exists (select 1 from public.products where id = old.product_id)
    then
      return old;
    end if;
  elsif new.created_by is null
    and to_jsonb(new) - 'created_by' = to_jsonb(old) - 'created_by'
  then
    return new;
  end if;
  raise exception 'cost_history_locked' using errcode = 'P0001';
end;
$$;
revoke execute on function private.keep_cost_change() from public;
create trigger product_cost_changes_keep
  before update or delete on public.product_cost_changes
  for each row execute function private.keep_cost_change();

alter table public.product_cost_changes enable row level security;
revoke all on public.product_cost_changes from anon, authenticated;
grant select on public.product_cost_changes to authenticated;
-- Costs: owner and manager only, like product_costs (T-INV-8).
create policy product_cost_changes_select_by_manager
  on public.product_cost_changes
  for select to authenticated
  using (private.has_role(shop_id, '{owner,manager}'));

-- Every change of a cost, whoever makes it. receive_purchase_order says
-- which delivery caused it (a setting for this transaction only); otherwise
-- it was by hand.
create function private.record_cost_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The first cost of a product (from 0, when nothing has been recorded
  -- yet) is where it starts, not a change: creating or importing a product
  -- sets it right after the 0 row. A delivery always counts.
  if new.cost_price is distinct from old.cost_price
    and not (
      old.cost_price = 0
      and nullif(current_setting('shop_os.cost_receipt', true), '') is null
      and not exists (
        select 1 from public.product_cost_changes c
        where c.shop_id = new.shop_id and c.product_id = new.product_id
      )
    )
  then
    insert into public.product_cost_changes
      (shop_id, product_id, old_cost, new_cost, receipt_id, created_by)
    values (
      new.shop_id, new.product_id, old.cost_price, new.cost_price,
      nullif(current_setting('shop_os.cost_receipt', true), '')::uuid,
      auth.uid()
    );
  end if;
  return null;
end;
$$;
revoke execute on function private.record_cost_change() from public;
create trigger product_costs_record_change
  after update of cost_price on public.product_costs
  for each row execute function private.record_cost_change();

-- ---------------------------------------------------------------------------
-- 3. receive_purchase_order (T-PUR-2), the same plus the cost step.
-- ---------------------------------------------------------------------------
create or replace function public.receive_purchase_order(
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

  -- T-PUR-3: the new cost of each product, from what is on hand BEFORE this
  -- delivery (so before its stock movements below). The history trigger on
  -- product_costs records it with this receipt as the cause.
  -- Lock the products' cost rows first, in a statement of its own: another
  -- delivery of the same product (another order, so not held by the order
  -- lock) waits here, and the next statement then counts its stock. Without
  -- it both used the stock from before either (62.50 instead of 60.00).
  perform 1
  from public.product_costs pc
  where pc.shop_id = p_shop_id
    and pc.product_id in (
      select (l ->> 'product_id')::uuid from jsonb_array_elements(p_lines) l
    )
  order by pc.product_id
  for update;
  perform set_config('shop_os.cost_receipt', p_id::text, true);
  update public.product_costs pc
  set cost_price = private.new_product_cost(
    'weighted_average', coalesce(s.on_hand, 0), pc.cost_price, l.qty,
    l.unit_cost
  )
  from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric, unit_cost bigint)
  left join lateral (
    select sum(m.qty) as on_hand
    from public.stock_movements m
    where m.shop_id = p_shop_id and m.product_id = l.product_id
  ) s on true
  where pc.shop_id = p_shop_id and pc.product_id = l.product_id;
  perform set_config('shop_os.cost_receipt', '', true);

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
