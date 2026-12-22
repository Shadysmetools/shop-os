-- T-PUR-1: purchase orders to suppliers (PRD 05).
--
--   draft PO-0001 --mark sent--> sent --receive (T-PUR-2)--> partially_received --> received
--   draft, sent, partially_received --cancel--> cancelled
--
-- A purchase order never changes stock: only a goods receipt does (T-PUR-2).
-- Its lines are cost prices, so only owners and managers see it (T-INV-8:
-- a cashier never sees a cost). Nobody writes to these tables directly: the
-- functions below check who is asking and do each step in one transaction.

-- ---------------------------------------------------------------------------
-- 1. One numbering for every document: PO-0001 joins Q-, SO- and INV-0001.
--    Same counter table, one row per shop and type.
-- ---------------------------------------------------------------------------
alter table public.doc_counters
  drop constraint doc_counters_doc_type_check,
  add constraint doc_counters_doc_type_check
    check (doc_type in ('quotation', 'order', 'invoice', 'purchase_order'));

-- The next number, like PO-0001. The counter row stays locked until the
-- transaction ends, so two at once wait for each other; if one fails, its
-- number is given back. After 9999 it just gets longer.
create function private.next_doc_number(p_shop_id uuid, p_type text)
returns text
language sql
set search_path = ''
as $$
  insert into public.doc_counters as c (shop_id, doc_type, last_number)
  values (p_shop_id, p_type, 1)
  on conflict (shop_id, doc_type)
    do update set last_number = c.last_number + 1
  returning
    case p_type
      when 'quotation' then 'Q-'
      when 'order' then 'SO-'
      when 'invoice' then 'INV-'
      when 'purchase_order' then 'PO-'
    end
    || lpad(c.last_number::text, greatest(4, length(c.last_number::text)), '0');
$$;

-- The sales functions keep calling this name.
create or replace function private.next_sales_number(p_shop_id uuid, p_type text)
returns text
language sql
set search_path = ''
as $$
  select private.next_doc_number(p_shop_id, p_type);
$$;

-- ---------------------------------------------------------------------------
-- 2. The tables
-- ---------------------------------------------------------------------------
create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  number text not null,
  status text not null default 'draft' check (
    status in ('draft', 'sent', 'partially_received', 'received', 'cancelled')
  ),
  -- A supplier, or a contact who is both (checked when it is saved).
  supplier_id uuid not null,
  expected_date date,
  -- Piastres. At most 10 billion EGP, so it's exact in JavaScript.
  total bigint not null default 0 check (total between 0 and 1000000000000),
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (shop_id, number),
  unique (shop_id, id),
  foreign key (shop_id, supplier_id) references public.contacts (shop_id, id)
);

-- The list, newest first; "the orders of this supplier".
create index purchase_orders_shop_created_idx
  on public.purchase_orders (shop_id, created_at desc, id);
create index purchase_orders_supplier_idx
  on public.purchase_orders (shop_id, supplier_id);

create table public.purchase_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  po_id uuid not null,
  position int not null,
  product_id uuid not null,
  -- Copies of the product when it was ordered.
  name_ar text,
  name_en text,
  unit text not null check (unit in ('piece', 'box', 'kg', 'liter')),
  qty_ordered numeric(12, 3) not null
    check (qty_ordered > 0 and qty_ordered <> 'NaN'),
  -- Filled in by the goods receipts (T-PUR-2). Never more than ordered (PRD 05).
  qty_received numeric(12, 3) not null default 0
    check (qty_received >= 0 and qty_received <= qty_ordered),
  unit_cost bigint not null check (unit_cost >= 0),
  line_total bigint not null check (line_total between 0 and 1000000000000),
  constraint purchase_lines_math_check
    check (line_total = round(qty_ordered * unit_cost)),
  unique (po_id, product_id),
  foreign key (shop_id, po_id)
    references public.purchase_orders (shop_id, id) on delete cascade,
  foreign key (shop_id, product_id) references public.products (shop_id, id)
);
create index purchase_lines_product_idx
  on public.purchase_lines (shop_id, product_id);

create trigger purchase_orders_name
  before insert on public.purchase_orders
  for each row execute function private.stock_movement_name();
comment on function private.stock_movement_name() is
  'Shared by stock_movements, contact_ledger, contact_notes, sales_documents and purchase_orders: use only created_by and created_by_name here.';

-- ---------------------------------------------------------------------------
-- 3. Rules that hold for everyone, the functions of later tickets too. The
--    same list of moves is in src/lib/purchasing/purchase-status.ts: change
--    both together (a database test compares them).
-- ---------------------------------------------------------------------------
create function private.purchase_move_allowed(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_from, p_to) in (
    ('draft', 'sent'),
    ('draft', 'cancelled'),
    ('sent', 'partially_received'),
    ('sent', 'received'),
    ('sent', 'cancelled'),
    ('partially_received', 'received'),
    -- Only the rest is cancelled: what arrived stays.
    ('partially_received', 'cancelled')
  );
$$;

-- Lines can change while the order is a draft or sent, until the first
-- delivery (PRD 05). Security definer: it must see every line.
create function private.purchase_order_editable(p_po_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.purchase_orders
    where id = p_po_id and status in ('draft', 'sent')
  ) and not exists (
    select 1 from public.purchase_lines
    where po_id = p_po_id and qty_received > 0
  );
$$;

create function private.guard_purchase_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> old.status
    and not private.purchase_move_allowed(old.status, new.status) then
    raise exception 'purchase_move_not_allowed' using errcode = 'P0001';
  end if;
  if new.id <> old.id
    or new.shop_id <> old.shop_id
    or new.number <> old.number
    or new.created_at <> old.created_at
    or new.created_by_name is distinct from old.created_by_name
    -- The person only changes to null: their account was deleted.
    or (new.created_by is not null and new.created_by is distinct from old.created_by)
    or ((
        new.supplier_id <> old.supplier_id
        or new.expected_date is distinct from old.expected_date
        or new.total <> old.total
      ) and not private.purchase_order_editable(old.id)) then
    raise exception 'purchase_locked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger purchase_orders_guard
  before update on public.purchase_orders
  for each row execute function private.guard_purchase_order();

-- Never deleted, only cancelled: its number would be missing. Only with its
-- whole shop.
create function private.keep_purchase_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.shops where id = old.shop_id) then
    raise exception 'purchase_locked' using errcode = 'P0001';
  end if;
  return old;
end;
$$;
create trigger purchase_orders_keep
  before delete on public.purchase_orders
  for each row execute function private.keep_purchase_order();

-- A line is added, changed or removed only while the order can be edited.
-- What arrived (qty_received) is T-PUR-2's, and is the one change allowed
-- after that: while the order is sent or partly received, and only upwards.
create function private.guard_purchase_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- When a whole shop is deleted, let its lines go too.
  if not exists (
    select 1 from public.shops
    where id = case when tg_op = 'DELETE' then old.shop_id else new.shop_id end
  ) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE'
    and (new.id, new.shop_id, new.po_id, new.position, new.product_id,
         new.name_ar, new.name_en, new.unit, new.qty_ordered, new.unit_cost,
         new.line_total)
      is not distinct from
        (old.id, old.shop_id, old.po_id, old.position, old.product_id,
         old.name_ar, old.name_en, old.unit, old.qty_ordered, old.unit_cost,
         old.line_total) then
    -- Nothing, or only what arrived, changed (saving a draft again rewrites
    -- its lines as they are). What arrived changes only while goods can
    -- arrive, and never goes down (that would unlock the order).
    if new.qty_received is distinct from old.qty_received
      and (new.qty_received < old.qty_received or not exists (
      select 1 from public.purchase_orders
      where id = new.po_id and status in ('sent', 'partially_received')
    )) then
      raise exception 'purchase_locked' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if (tg_op <> 'INSERT' and not private.purchase_order_editable(old.po_id))
    or (tg_op <> 'DELETE' and not private.purchase_order_editable(new.po_id)) then
    raise exception 'purchase_locked' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger purchase_lines_guard
  before insert or update or delete on public.purchase_lines
  for each row execute function private.guard_purchase_line();

-- ---------------------------------------------------------------------------
-- 4. RLS: owners and managers read; nobody writes directly.
-- ---------------------------------------------------------------------------
alter table public.purchase_orders enable row level security;
alter table public.purchase_lines enable row level security;
revoke all on public.purchase_orders, public.purchase_lines
  from anon, authenticated;
grant select on public.purchase_orders, public.purchase_lines to authenticated;

create policy purchase_orders_select_if_manager on public.purchase_orders
  for select to authenticated
  using (private.has_role(shop_id, '{owner,manager}'));

-- If I may see the order (the policy above applies here too), I may see its
-- lines.
create policy purchase_lines_select_with_order on public.purchase_lines
  for select to authenticated
  using (
    exists (
      select 1 from public.purchase_orders o where o.id = purchase_lines.po_id
    )
  );

-- ---------------------------------------------------------------------------
-- 5. The steps. They run as their owner, because the caller has no write
--    rights, so they check everything themselves. Errors are message keys
--    the app turns into a friendly sentence.
-- ---------------------------------------------------------------------------

-- The order, locked, if the caller is its shop's owner or manager. Another
-- shop's looks exactly like one that doesn't exist.
create function private.lock_purchase_order(p_shop_id uuid, p_id uuid)
returns public.purchase_orders
language plpgsql
set search_path = ''
as $$
declare
  v_po public.purchase_orders;
begin
  select * into v_po
  from public.purchase_orders
  where id = p_id and shop_id = p_shop_id
    and private.has_role(p_shop_id, '{owner,manager}')
  for update;
  if not found then
    raise exception 'purchase_not_found' using errcode = 'PT404';
  end if;
  return v_po;
end;
$$;

-- Makes the draft, or changes it. p_lines: [{product_id, qty, unit_cost}],
-- in the order they are shown. The cost is what we expect to pay; the cost
-- entered when the goods arrive wins (PRD 05, T-PUR-2).
create function public.save_purchase_order(
  p_shop_id uuid,
  p_id uuid,
  p_supplier_id uuid,
  p_expected_date text,
  p_lines jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po public.purchase_orders;
  v_date date;
  v_count int;
  v_total numeric;
begin
  if not private.has_role(p_shop_id, '{owner,manager}') then
    raise exception 'purchase_not_found' using errcode = 'PT404';
  end if;
  if p_id is null or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 200
    or exists (
      select 1
      from jsonb_to_recordset(p_lines)
        as l (product_id uuid, qty numeric, unit_cost numeric)
      where l.product_id is null
        or l.qty is null or l.qty = 'NaN' or l.qty <= 0
        or l.qty > 999999999 or l.qty <> round(l.qty, 3)
        or l.unit_cost is null or l.unit_cost = 'NaN' or l.unit_cost < 0
        or l.unit_cost > 1000000000000 or l.unit_cost <> trunc(l.unit_cost)
    )
    or (
      select count(*) <> count(distinct l.product_id)
      from jsonb_to_recordset(p_lines) as l (product_id uuid)
    ) then
    raise exception 'purchase_lines_invalid' using errcode = '22023';
  end if;
  if p_expected_date is not null then
    if p_expected_date !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'purchase_date_invalid' using errcode = '22023';
    end if;
    begin
      v_date := p_expected_date::date;
    exception when others then
      raise exception 'purchase_date_invalid' using errcode = '22023';
    end;
  end if;

  if not exists (select 1 from public.purchase_orders where id = p_id) then
    begin
      insert into public.purchase_orders
        (id, shop_id, number, supplier_id, created_by)
      select
        p_id, p_shop_id, private.next_doc_number(p_shop_id, 'purchase_order'),
        c.id, auth.uid()
      from public.contacts c
      where c.shop_id = p_shop_id and c.id = p_supplier_id
        and c.type in ('supplier', 'both') and c.is_active;
      if not found then
        raise exception 'purchase_supplier_not_found' using errcode = 'P0001';
      end if;
    exception when unique_violation then
      -- The same request, sent twice at the same moment: the other one saved
      -- it first. Go on and find that one below.
      null;
    end;
  end if;
  v_po := private.lock_purchase_order(p_shop_id, p_id);
  if not private.purchase_order_editable(p_id) then
    raise exception 'purchase_locked' using errcode = 'P0001';
  end if;

  -- An archived supplier can't be picked, but the one already on it may stay.
  if not exists (
    select 1 from public.contacts
    where shop_id = p_shop_id and id = p_supplier_id
      and type in ('supplier', 'both')
      and (is_active or id = v_po.supplier_id)
  ) then
    raise exception 'purchase_supplier_not_found' using errcode = 'P0001';
  end if;

  delete from public.purchase_lines
  where po_id = p_id
    and product_id not in (
      select l.product_id from jsonb_to_recordset(p_lines) as l (product_id uuid)
    );
  begin
    insert into public.purchase_lines as old_line
      (shop_id, po_id, position, product_id, name_ar, name_en, unit,
       qty_ordered, unit_cost, line_total)
    select
      p_shop_id, p_id, l.position, p.id, p.name_ar, p.name_en, p.unit, l.qty,
      l.unit_cost, round(l.qty * l.unit_cost)
    from rows from (
      jsonb_to_recordset(p_lines)
        as (product_id uuid, qty numeric, unit_cost bigint)
    ) with ordinality as l (product_id, qty, unit_cost, position)
    join public.products p on p.shop_id = p_shop_id and p.id = l.product_id
    -- An archived product can't be added, but one already on it may stay.
    where p.is_active or exists (
      select 1 from public.purchase_lines o
      where o.po_id = p_id and o.product_id = p.id
    )
    on conflict (po_id, product_id) do update set
      position = excluded.position,
      qty_ordered = excluded.qty_ordered,
      unit_cost = excluded.unit_cost,
      line_total = excluded.line_total;
    get diagnostics v_count = row_count;
  exception when check_violation or numeric_value_out_of_range then
    raise exception 'purchase_total_too_big' using errcode = 'P0001';
  end;
  if v_count <> jsonb_array_length(p_lines) then
    raise exception 'purchase_product_not_found' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.purchase_lines
    where po_id = p_id and unit in ('piece', 'box')
      and qty_ordered <> trunc(qty_ordered)
  ) then
    raise exception 'purchase_whole_units_only' using errcode = 'P0001';
  end if;

  select sum(line_total) into v_total
  from public.purchase_lines where po_id = p_id;
  if v_total > 1000000000000 then
    raise exception 'purchase_total_too_big' using errcode = 'P0001';
  end if;
  update public.purchase_orders
  set supplier_id = p_supplier_id, expected_date = v_date, total = v_total
  where id = p_id;
end;
$$;
revoke execute on function public.save_purchase_order(uuid, uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.save_purchase_order(uuid, uuid, uuid, text, jsonb) to authenticated;

-- Draft -> sent: it went to the supplier (the PDF on WhatsApp, T-PUR-1).
create function public.mark_purchase_order_sent(p_shop_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po public.purchase_orders;
begin
  v_po := private.lock_purchase_order(p_shop_id, p_id);
  -- Twice is a mistake too (the trigger only sees a change).
  if not private.purchase_move_allowed(v_po.status, 'sent') then
    raise exception 'purchase_move_not_allowed' using errcode = 'P0001';
  end if;
  update public.purchase_orders set status = 'sent' where id = p_id;
end;
$$;
revoke execute on function public.mark_purchase_order_sent(uuid, uuid) from public, anon;
grant execute on function public.mark_purchase_order_sent(uuid, uuid) to authenticated;

-- Draft, sent or partly received -> cancelled. Stock doesn't change: an order
-- never changed it, and what already arrived stays.
create function public.cancel_purchase_order(p_shop_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po public.purchase_orders;
begin
  v_po := private.lock_purchase_order(p_shop_id, p_id);
  -- Twice is a mistake too (the trigger only sees a change).
  if not private.purchase_move_allowed(v_po.status, 'cancelled') then
    raise exception 'purchase_move_not_allowed' using errcode = 'P0001';
  end if;
  update public.purchase_orders set status = 'cancelled' where id = p_id;
end;
$$;
revoke execute on function public.cancel_purchase_order(uuid, uuid) from public, anon;
grant execute on function public.cancel_purchase_order(uuid, uuid) to authenticated;
