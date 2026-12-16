-- T-SAL-4: payments (PRD 04, SAL-5), and what customers owe.
--
--   An invoice for a customer: +total on their balance (contact_ledger).
--   Each payment: one row in payments, and -amount on their balance.
-- So "on account" is not a payment: it is what's left to pay. A customer is
-- required for it; a walk-in pays everything at once.

-- ---------------------------------------------------------------------------
-- Money in, or back out when an invoice is cancelled. Rows are only added:
-- nobody writes here directly, and no function changes or deletes one.
-- ---------------------------------------------------------------------------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  -- The order they were added: payments of one sale have the same created_at.
  seq bigint generated always as identity,
  document_id uuid not null,
  contact_id uuid, -- null = a walk-in customer
  direction text not null check (direction in ('in', 'out')),
  -- "wallet", "bank" and "link" aren't on the screens yet. They're here so
  -- that a new method needs no migration.
  method text not null check (method in ('cash', 'card', 'wallet', 'bank', 'link')),
  -- Piastres: what stays in the shop.
  amount bigint not null check (amount between 1 and 1000000000000),
  -- Cash: what they handed over. The change is received - amount.
  received bigint check (received between 1 and 1000000000000),
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  constraint payments_change_check check (
    received is null
    or (method = 'cash' and direction = 'in' and received >= amount)
  ),
  foreign key (shop_id, document_id)
    references public.sales_documents (shop_id, id) on delete cascade,
  foreign key (shop_id, contact_id) references public.contacts (shop_id, id)
);
create index payments_document_idx on public.payments (shop_id, document_id);

comment on function private.stock_movement_name() is
  'Shared by stock_movements, contact_ledger, contact_notes, sales_documents and payments: use only created_by and created_by_name here.';
create trigger payments_name
  before insert on public.payments
  for each row execute function private.stock_movement_name();

alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated;
-- Everything except created_by_name (a cashier only gets first names). A NEW
-- column needs its own grant.
grant select (
  id, shop_id, seq, document_id, contact_id, direction, method, amount,
  received, created_by, created_at
) on public.payments to authenticated;
-- If I may see the sale (its own policy applies here too, D4), I may see
-- what was paid for it.
create policy payments_select_with_document on public.payments
  for select to authenticated
  using (
    exists (
      select 1 from public.sales_documents d
      where d.id = payments.document_id
    )
  );

-- ---------------------------------------------------------------------------
-- The sales made before this. A quick sale was always cash, paid in full
-- (T-SAL-3). An order's invoice was never paid here, so it is owed. The
-- cancelled ones end at 0 either way.
-- ---------------------------------------------------------------------------
insert into public.payments
  (shop_id, document_id, direction, method, amount, created_by, created_at)
select shop_id, id, 'in', 'cash', total, created_by, created_at
from public.sales_documents
where type = 'invoice' and status = 'posted' and contact_id is null and total > 0
order by created_at;

insert into public.contact_ledger
  (shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by, created_at)
select shop_id, contact_id, total, 'invoice', 'invoice', id, created_by, created_at
from public.sales_documents
where type = 'invoice' and status = 'posted' and contact_id is not null and total > 0
order by created_at;

-- ---------------------------------------------------------------------------
-- Helpers, only for the functions below.
-- ---------------------------------------------------------------------------

-- The same rules as the table's checks, as a friendly refusal.
create function private.payment_ok(p_method text, p_amount bigint, p_received bigint)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_method in ('cash', 'card', 'wallet', 'bank', 'link')
    and p_amount between 1 and 1000000000000
    and (
      p_received is null
      or (p_method = 'cash' and p_received between p_amount and 1000000000000)
    ),
    false
  );
$$;

-- A sale sent without payments is cash, paid in full.
create function private.payments_or_cash(p_payments jsonb, p_total bigint)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_payments is not null then p_payments
    when p_total = 0 then '[]'::jsonb
    else jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', p_total))
  end;
$$;

-- The customer owes this invoice. p_paid_now: paid in the same step, so not
-- credit. Over their limit (CON-6; overCreditLimitBy in pricing.ts is the
-- same math) only an owner or manager may go on, after seeing the warning.
create function private.charge_customer(
  p_invoice public.sales_documents,
  p_paid_now bigint,
  p_over_limit_ok boolean
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_limit bigint;
  v_over numeric;
begin
  if p_invoice.contact_id is null or p_invoice.total = 0 then
    return;
  end if;
  -- Two invoices at once can't both use the last of the limit: this one
  -- already has its number, so the next one waits for the counter's lock.
  select credit_limit into v_limit
  from public.contacts
  where shop_id = p_invoice.shop_id and id = p_invoice.contact_id;
  if p_invoice.total > p_paid_now and v_limit is not null then
    select coalesce(sum(amount), 0) + p_invoice.total - p_paid_now - v_limit
    into v_over
    from public.contact_ledger
    where shop_id = p_invoice.shop_id and contact_id = p_invoice.contact_id;
    if v_over > 0 and not (
      coalesce(p_over_limit_ok, false)
      and private.has_role(p_invoice.shop_id, '{owner,manager}')
    ) then
      raise exception 'sale_over_limit' using
        errcode = 'P0001', detail = json_build_object('over', v_over)::text;
    end if;
  end if;
  insert into public.contact_ledger
    (shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by)
  values (
    p_invoice.shop_id, p_invoice.contact_id, p_invoice.total, 'invoice',
    'invoice', p_invoice.id, auth.uid()
  );
end;
$$;

-- One payment, and its line on the customer's balance.
create function private.record_payment(
  p_invoice public.sales_documents,
  p_id uuid,
  p_direction text,
  p_method text,
  p_amount bigint,
  p_received bigint
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.payments
    (id, shop_id, document_id, contact_id, direction, method, amount, received,
     created_by)
  values (
    p_id, p_invoice.shop_id, p_invoice.id, p_invoice.contact_id, p_direction,
    p_method, p_amount, p_received, auth.uid()
  );
  if p_invoice.contact_id is not null then
    insert into public.contact_ledger
      (shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by)
    values (
      p_invoice.shop_id, p_invoice.contact_id,
      case p_direction when 'in' then -p_amount else p_amount end,
      'payment', 'payment', p_id, auth.uid()
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- add_invoice_payment: the customer pays (a part of) a posted invoice. Never
-- more than is left. p_id is made by the app: sent twice, saved once.
-- ---------------------------------------------------------------------------
create function public.add_invoice_payment(
  p_shop_id uuid,
  p_id uuid,
  p_invoice_id uuid,
  p_method text,
  p_amount bigint,
  p_received bigint default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Locked: two payments at once go one after the other.
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_invoice_id);
  v_paid numeric;
begin
  if p_id is null or not private.payment_ok(p_method, p_amount, p_received) then
    raise exception 'sale_payment_invalid' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.payments
    where id = p_id and document_id = p_invoice_id and direction = 'in'
      and method = p_method and amount = p_amount
      and received is not distinct from p_received
  ) then
    return; -- sent again after a lost answer
  end if;
  if v_doc.type <> 'invoice' or v_doc.status <> 'posted' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payments where id = p_id) then
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount), 0) into v_paid
  from public.payments
  where shop_id = p_shop_id and document_id = p_invoice_id;
  if v_paid + p_amount > v_doc.total then
    raise exception 'sale_payment_too_big' using errcode = 'P0001';
  end if;
  perform private.record_payment(
    v_doc, p_id, 'in', p_method, p_amount, p_received
  );
end;
$$;
revoke execute on function public.add_invoice_payment(uuid, uuid, uuid, text, bigint, bigint) from public, anon;
grant execute on function public.add_invoice_payment(uuid, uuid, uuid, text, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- create_sales_invoice: as before, and now the customer owes its total.
-- Replaced, not added: two functions with this name would confuse the API.
-- The app that is running meanwhile calls it without the new parameter.
-- ---------------------------------------------------------------------------
drop function public.create_sales_invoice(uuid, uuid);
create function public.create_sales_invoice(
  p_shop_id uuid,
  p_order_id uuid,
  p_over_limit_ok boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_order_id);
  v_invoice public.sales_documents;
  v_id uuid;
begin
  if v_doc.type <> 'order' or v_doc.status <> 'confirmed' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  perform private.lock_sale_products(p_shop_id, p_order_id);
  perform private.check_sale_stock(p_order_id, false);

  update public.sales_documents set status = 'invoiced' where id = p_order_id;
  perform private.release_order_stock(p_order_id);
  v_id := private.copy_sale(v_doc, 'invoice', 'posted');
  perform private.deliver_invoice(v_id);
  select * into v_invoice from public.sales_documents where id = v_id;
  perform private.charge_customer(v_invoice, 0, p_over_limit_ok);
  return v_id;
end;
$$;
revoke execute on function public.create_sales_invoice(uuid, uuid, boolean) from public, anon;
grant execute on function public.create_sales_invoice(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- cancel_sale: as before. An invoice also gives back what was paid, the same
-- way it was paid, and takes itself off the customer's balance.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_sale(p_shop_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_id);
  v_paid record;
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

    if v_doc.contact_id is not null and v_doc.total > 0 then
      insert into public.contact_ledger
        (shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by)
      values (
        p_shop_id, v_doc.contact_id, -v_doc.total, 'invoice', 'invoice', p_id,
        auth.uid()
      );
    end if;
    for v_paid in
      select method, sum(amount)::bigint as amount
      from public.payments
      where shop_id = p_shop_id and document_id = p_id
      group by method
      order by min(seq)
    loop
      perform private.record_payment(
        v_doc, gen_random_uuid(), 'out', v_paid.method, v_paid.amount, null
      );
    end loop;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- quick_sale: as in T-SAL-3 (a retry is saved once, the prices are the
-- database's), and now with a customer and payments:
--   p_contact_id: required if something is left to pay.
--   p_payments:   [{method, amount, received}], one per method. null = all of
--                 it in cash, as the app sent it before.
-- ---------------------------------------------------------------------------
drop function public.quick_sale(uuid, uuid, jsonb, bigint);
create function public.quick_sale(
  p_shop_id uuid,
  p_id uuid,
  p_lines jsonb,
  p_total bigint,
  p_contact_id uuid default null,
  p_payments jsonb default null,
  p_over_limit_ok boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.sales_documents;
  v_invoice public.sales_documents;
  v_contact_name text;
  v_paid numeric;
  v_payment record;
  v_count int;
  v_halves boolean;
  v_total numeric;
  v_prices jsonb;
begin
  if not private.is_member(p_shop_id) then
    raise exception 'sale_not_found' using errcode = 'PT404';
  end if;
  -- The same rules as save_quotation.
  if p_id is null or p_total is null
    or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'sale_lines_invalid' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 200
    or exists (
      select 1
      from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
      where l.product_id is null or l.qty is null or l.qty = 'NaN' or l.qty <= 0
        or l.qty > 999999999 or l.qty <> round(l.qty, 3)
    )
    or (
      select count(*) <> count(distinct l.product_id)
      from jsonb_to_recordset(p_lines) as l (product_id uuid)
    ) then
    raise exception 'sale_lines_invalid' using errcode = '22023';
  end if;

  if jsonb_typeof(p_payments) <> 'array'
    or exists (
      select 1
      from jsonb_to_recordset(p_payments)
        as y (method text, amount bigint, received bigint)
      where not private.payment_ok(y.method, y.amount, y.received)
    )
    or (
      select count(*) <> count(distinct y.method)
      from jsonb_to_recordset(p_payments) as y (method text)
    ) then
    raise exception 'sale_payment_invalid' using errcode = '22023';
  end if;

  -- The same lock, in the same order, as lock_sale_products.
  perform 1
  from public.products
  where shop_id = p_shop_id and id in (
    select l.product_id from jsonb_to_recordset(p_lines) as l (product_id uuid)
  )
  order by id
  for no key update;

  -- Sent again after a lost answer: it's already sold. After the lock, so the
  -- same request twice at one moment waits here and finds it.
  select * into v_old from public.sales_documents where id = p_id;
  if found then
    -- Somebody else's looks like one that doesn't exist.
    if v_old.shop_id <> p_shop_id
      or v_old.created_by is distinct from auth.uid() then
      raise exception 'sale_not_found' using errcode = 'PT404';
    end if;
    if v_old.type = 'invoice' and v_old.source_id is null
      and v_old.contact_id is not distinct from p_contact_id
      and not exists (
        -- What was paid in the sale itself (the same moment), not later.
        select 1
        from jsonb_to_recordset(private.payments_or_cash(p_payments, v_old.total))
          as y (method text, amount bigint, received bigint)
        full join (
          select method, amount, received from public.payments
          where document_id = p_id and created_at = v_old.created_at
        ) o on o.method = y.method and o.amount = y.amount
        where y.method is null or o.method is null
          or o.received is distinct from y.received
      )
      and not exists (
      select 1
      from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
      full join (
        select product_id, qty from public.sales_lines where document_id = p_id
      ) o on o.product_id = l.product_id and o.qty = l.qty
      where l.product_id is null or o.product_id is null
    ) then
      return p_id;
    end if;
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;

  select
    count(*),
    bool_or(p.unit in ('piece', 'box') and l.qty <> trunc(l.qty)),
    sum(round(l.qty * p.sale_price)),
    jsonb_agg(
      jsonb_build_object('productId', p.id, 'unitPrice', p.sale_price)
      order by l.position
    )
  into v_count, v_halves, v_total, v_prices
  from rows from (
    jsonb_to_recordset(p_lines) as (product_id uuid, qty numeric)
  ) with ordinality as l (product_id, qty, position)
  join public.products p
    on p.shop_id = p_shop_id and p.id = l.product_id and p.is_active;
  if v_count <> jsonb_array_length(p_lines) then
    raise exception 'sale_product_not_found' using errcode = 'P0001';
  end if;
  if v_halves then
    raise exception 'sale_whole_units_only' using errcode = 'P0001';
  end if;
  if v_total > 1000000000000 then
    raise exception 'sale_total_too_big' using errcode = 'P0001';
  end if;
  if v_total <> p_total then
    raise exception 'sale_price_changed' using
      errcode = 'P0001', detail = v_prices::text;
  end if;

  if p_contact_id is not null then
    select name into v_contact_name
    from public.contacts
    where shop_id = p_shop_id and id = p_contact_id and is_active;
    if not found then
      raise exception 'sale_contact_not_found' using errcode = 'P0001';
    end if;
  end if;
  p_payments := private.payments_or_cash(p_payments, v_total::bigint);
  select coalesce(sum(y.amount), 0) into v_paid
  from jsonb_to_recordset(p_payments) as y (amount bigint);
  if v_paid > v_total then
    raise exception 'sale_payment_too_big' using errcode = 'P0001';
  end if;
  if v_paid < v_total and p_contact_id is null then
    raise exception 'sale_customer_required' using errcode = 'P0001';
  end if;

  begin
    insert into public.sales_documents
      (id, shop_id, type, number, status, contact_id, contact_name, total,
       created_by)
    values (
      p_id, p_shop_id, 'invoice',
      private.next_sales_number(p_shop_id, 'invoice'), 'posted', p_contact_id,
      v_contact_name, v_total, auth.uid()
    )
    returning * into v_invoice;
  exception when unique_violation then
    -- Another sale took this id a moment ago.
    raise exception 'sale_locked' using errcode = 'P0001';
  end;
  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, line_total, unit_cost)
  select
    p_shop_id, p_id, l.position, p.id, p.name_ar, p.name_en, p.unit, l.qty,
    p.sale_price, round(l.qty * p.sale_price), coalesce(c.cost_price, 0)
  from rows from (
    jsonb_to_recordset(p_lines) as (product_id uuid, qty numeric)
  ) with ordinality as l (product_id, qty, position)
  join public.products p on p.shop_id = p_shop_id and p.id = l.product_id
  left join public.product_costs c on c.product_id = p.id;

  -- What confirmed orders hold isn't for sale (D3).
  perform private.check_sale_stock(p_id, true);
  perform private.deliver_invoice(p_id);

  perform private.charge_customer(v_invoice, v_paid::bigint, p_over_limit_ok);
  for v_payment in
    select y.* from rows from (
      jsonb_to_recordset(p_payments) as (method text, amount bigint, received bigint)
    ) with ordinality as y (method, amount, received, position)
    order by y.position
  loop
    perform private.record_payment(
      v_invoice, gen_random_uuid(), 'in', v_payment.method, v_payment.amount,
      v_payment.received
    );
  end loop;
  return p_id;
end;
$$;
revoke execute on function public.quick_sale(uuid, uuid, jsonb, bigint, uuid, jsonb, boolean) from public, anon;
grant execute on function public.quick_sale(uuid, uuid, jsonb, bigint, uuid, jsonb, boolean) to authenticated;
