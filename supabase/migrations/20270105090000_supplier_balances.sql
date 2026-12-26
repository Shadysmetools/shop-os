-- T-PUR-4 (PRD 05, PUR-4 and PUR-5): what the shop owes its suppliers.
--
--   A delivery makes a bill, BILL-0001:   -total on the supplier's balance.
--   A payment to them:                    +amount.
-- The balance is the contact ledger's sum (T-CON-4), with its sign rule:
-- below 0 = we owe them. A payment goes against the whole balance, not
-- against one bill, like the page of a supplier in a notebook.

-- ---------------------------------------------------------------------------
-- 1. BILL- joins the numbers every document has (T-PUR-1).
-- ---------------------------------------------------------------------------
alter table public.doc_counters
  drop constraint doc_counters_doc_type_check,
  add constraint doc_counters_doc_type_check check (
    doc_type in ('quotation', 'order', 'invoice', 'purchase_order', 'supplier_bill')
  );

create or replace function private.next_doc_number(p_shop_id uuid, p_type text)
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
      when 'supplier_bill' then 'BILL-'
    end
    || lpad(c.last_number::text, greatest(4, length(c.last_number::text)), '0');
$$;

-- ---------------------------------------------------------------------------
-- 2. The tables. Rows are only added, by the functions below.
-- ---------------------------------------------------------------------------
create table public.supplier_bills (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  number text not null,
  supplier_id uuid not null,
  receipt_id uuid not null unique, -- one bill per delivery
  -- Piastres: the sum of its lines, each rounded, at the cost charged.
  total bigint not null check (total between 1 and 1000000000000),
  created_at timestamptz not null default now(),
  unique (shop_id, number),
  foreign key (shop_id, supplier_id) references public.contacts (shop_id, id),
  foreign key (shop_id, receipt_id)
    references public.goods_receipts (shop_id, id) on delete cascade
);
create index supplier_bills_supplier_idx
  on public.supplier_bills (shop_id, supplier_id, created_at desc);

create table public.supplier_payments (
  id uuid primary key, -- from the browser: sent twice, saved once
  shop_id uuid not null references public.shops (id) on delete cascade,
  supplier_id uuid not null,
  method text not null check (method in ('cash', 'bank', 'wallet')),
  amount bigint not null check (amount between 1 and 1000000000000),
  note text check (length(note) between 1 and 200),
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  foreign key (shop_id, supplier_id) references public.contacts (shop_id, id)
);
create index supplier_payments_supplier_idx
  on public.supplier_payments (shop_id, supplier_id, created_at desc);

create trigger supplier_payments_name
  before insert on public.supplier_payments
  for each row execute function private.stock_movement_name();
comment on function private.stock_movement_name() is
  'Shared by stock_movements, contact_ledger, contact_notes, sales_documents, payments, purchase_orders, goods_receipts, product_cost_changes and supplier_payments: use only created_by and created_by_name here.';

-- Never changed or deleted, only with the whole shop. As for goods receipts
-- (T-PUR-2), whose guard forgot one thing, fixed here for all of them: when
-- an account is deleted, created_by becomes null (the name stays). It
-- refused that, so someone who had received goods could not be deleted.
create or replace function private.keep_goods_receipt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
    and to_jsonb(old) ->> 'created_by' is not null
    and to_jsonb(new) ->> 'created_by' is null
    and to_jsonb(new) - 'created_by' = to_jsonb(old) - 'created_by' then
    return new;
  end if;
  if exists (select 1 from public.shops where id = old.shop_id) then
    raise exception 'purchase_locked' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger supplier_bills_keep
  before update or delete on public.supplier_bills
  for each row execute function private.keep_goods_receipt();
create trigger supplier_payments_keep
  before update or delete on public.supplier_payments
  for each row execute function private.keep_goods_receipt();

-- RLS: owner and manager, like the purchase orders (they are costs, T-INV-8).
alter table public.supplier_bills enable row level security;
alter table public.supplier_payments enable row level security;
revoke all on public.supplier_bills, public.supplier_payments
  from anon, authenticated;
grant select on public.supplier_bills, public.supplier_payments
  to authenticated;
create policy supplier_bills_select_if_manager on public.supplier_bills
  for select to authenticated
  using (private.has_role(shop_id, '{owner,manager}'));
create policy supplier_payments_select_if_manager on public.supplier_payments
  for select to authenticated
  using (private.has_role(shop_id, '{owner,manager}'));

-- ---------------------------------------------------------------------------
-- 3. The bill of one delivery, and its line on the supplier's balance. Dated
--    and signed like the delivery. Free goods make no bill.
-- ---------------------------------------------------------------------------
create function private.bill_receipt(p_receipt_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_receipt public.goods_receipts;
  v_supplier_id uuid;
  v_total numeric;
  v_bill_id uuid;
begin
  select * into strict v_receipt
  from public.goods_receipts where id = p_receipt_id;
  select supplier_id into strict v_supplier_id
  from public.purchase_orders where id = v_receipt.po_id;
  select coalesce(sum(round(qty * unit_cost)), 0) into v_total
  from public.goods_receipt_lines where receipt_id = p_receipt_id;
  if v_total = 0 then
    return;
  end if;
  if v_total > 1000000000000 then
    raise exception 'purchase_total_too_big' using errcode = 'P0001';
  end if;

  insert into public.supplier_bills
    (shop_id, number, supplier_id, receipt_id, total, created_at)
  values (
    v_receipt.shop_id,
    private.next_doc_number(v_receipt.shop_id, 'supplier_bill'),
    v_supplier_id, p_receipt_id, v_total, v_receipt.created_at
  )
  returning id into v_bill_id;
  insert into public.contact_ledger
    (shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by,
     created_at)
  values (
    v_receipt.shop_id, v_supplier_id, -v_total, 'bill', 'bill', v_bill_id,
    v_receipt.created_by, v_receipt.created_at
  );
end;
$$;
revoke execute on function private.bill_receipt(uuid) from public;

-- Someone we buy from or owe stays a supplier (or both): every role may edit
-- a contact, and as a "customer" what we owe them would leave the list and
-- could not be paid. Also with an open order: its delivery makes a bill. Security definer: a cashier can't see the bills.
create function private.keep_supplier_type()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.supplier_bills
    where shop_id = old.shop_id and supplier_id = old.id
  ) or exists (
    select 1 from public.purchase_orders
    where shop_id = old.shop_id and supplier_id = old.id
      and status in ('draft', 'sent', 'partially_received')
  ) or (
    select coalesce(sum(amount), 0) from public.contact_ledger
    where shop_id = old.shop_id and contact_id = old.id
  ) < 0 then
    raise exception 'contact_has_bills' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function private.keep_supplier_type() from public;
create trigger contacts_keep_supplier_type
  before update of type on public.contacts
  for each row when (old.type <> 'customer' and new.type = 'customer')
  execute function private.keep_supplier_type();

-- The deliveries from before this: we owe them too.
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.goods_receipts order by created_at, id loop
    perform private.bill_receipt(v_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. pay_supplier: owner or manager. Never more than we owe them.
-- ---------------------------------------------------------------------------
create function public.pay_supplier(
  p_shop_id uuid,
  p_id uuid,
  p_supplier_id uuid,
  p_method text,
  p_amount bigint,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(btrim(p_note), '');
  v_old public.supplier_payments;
  v_balance numeric;
begin
  -- Another shop looks exactly like a supplier that doesn't exist.
  if not private.is_member(p_shop_id) then
    raise exception 'contact_not_found' using errcode = 'PT404';
  end if;
  if not private.has_role(p_shop_id, '{owner,manager}') then
    raise exception 'contact_manager_only' using errcode = '42501';
  end if;
  if p_id is null or p_method is null or p_amount is null
    or p_method not in ('cash', 'bank', 'wallet')
    or p_amount not between 1 and 1000000000000
    or length(v_note) > 200 then
    raise exception 'supplier_payment_invalid' using errcode = '22023';
  end if;

  -- Locked: two payments at once go one after the other, so together they
  -- can't pay more than we owe. An archived supplier can still be paid.
  perform 1 from public.contacts
  where shop_id = p_shop_id and id = p_supplier_id
    and type in ('supplier', 'both')
  for no key update;
  if not found then
    raise exception 'contact_not_found' using errcode = 'PT404';
  end if;

  select * into v_old from public.supplier_payments where id = p_id;
  if found then
    if v_old.shop_id = p_shop_id and v_old.supplier_id = p_supplier_id
      and v_old.method = p_method and v_old.amount = p_amount
      and v_old.note is not distinct from v_note then
      return; -- sent again after a lost answer
    end if;
    raise exception 'supplier_payment_used' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into v_balance
  from public.contact_ledger
  where shop_id = p_shop_id and contact_id = p_supplier_id;
  if p_amount > -v_balance then
    raise exception 'supplier_payment_too_big' using errcode = 'P0001';
  end if;

  begin
    insert into public.supplier_payments
      (id, shop_id, supplier_id, method, amount, note, created_by)
    values (
      p_id, p_shop_id, p_supplier_id, p_method, p_amount, v_note, auth.uid()
    );
  exception when unique_violation then
    -- Another supplier's payment took this id a moment ago.
    raise exception 'supplier_payment_used' using errcode = 'P0001';
  end;
  insert into public.contact_ledger
    (shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by)
  values (
    p_shop_id, p_supplier_id, p_amount, 'supplier_payment', 'payment', p_id,
    auth.uid()
  );
end;
$$;
revoke execute on function public.pay_supplier(uuid, uuid, uuid, text, bigint, text) from public, anon;
grant execute on function public.pay_supplier(uuid, uuid, uuid, text, bigint, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. suppliers_owed: "Suppliers I owe". contacts_owing (T-CON-4) the other
--    way round, and for the same reasons a security definer function without
--    nested loops. Not an owner or manager of the shop = no rows.
-- ---------------------------------------------------------------------------
create function public.suppliers_owed(p_shop_id uuid, p_pattern text)
returns table (id uuid, name text, phone text, type text, balance bigint)
language sql
stable
security definer
set search_path = ''
set enable_nestloop = off
as $$
  select c.id, c.name, c.phone, c.type, b.balance
  from (
    select l.contact_id, sum(l.amount)::bigint as balance
    from public.contact_ledger l
    where l.shop_id = p_shop_id
    group by l.contact_id
    having sum(l.amount) < 0
  ) b
  join public.contacts c on c.shop_id = p_shop_id and c.id = b.contact_id
  where (select private.has_role(p_shop_id, '{owner,manager}'))
    and c.is_active
    and c.type in ('supplier', 'both')
    and c.search_text ilike p_pattern
$$;
revoke execute on function public.suppliers_owed(uuid, text) from public, anon;
grant execute on function public.suppliers_owed(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. receive_purchase_order (T-PUR-2, T-PUR-3), the same plus the bill.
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

  -- T-PUR-4: what we owe the supplier for it.
  perform private.bill_receipt(p_id);
end;
$$;
