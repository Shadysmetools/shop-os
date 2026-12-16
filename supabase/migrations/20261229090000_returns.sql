-- T-SAL-6: returns (PRD 04, SAL-8; decision D2).
--
--   The items: a stock movement +qty, type "returned", linked to the invoice.
--   The money: their worth comes off the customer's balance. What the customer
--   had already paid for them is given back (a payment "out"), or stays on
--   their account.
-- The invoice itself never changes. There is no "return invoice" with its own
-- number in v1 (D2): these two tables only remember what came back and why.

-- ---------------------------------------------------------------------------
-- One row per return, and one per product in it. Rows are only added: nobody
-- writes here directly, and no function changes or deletes one.
-- ---------------------------------------------------------------------------
create table public.sales_returns (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  seq bigint generated always as identity, -- the order they were added
  document_id uuid not null, -- the invoice
  -- The app's returnReasons (returns.ts) are the same list.
  reason text not null
    check (reason in ('faulty', 'wrong_item', 'changed_mind', 'other')),
  -- Piastres: what the items cost the customer, discounts included.
  amount bigint not null check (amount between 0 and 1000000000000),
  -- The part of it they had already paid. No method = it stays on their
  -- account.
  refund bigint not null check (refund between 0 and amount),
  refund_method text
    check (refund_method in ('cash', 'card', 'wallet', 'bank', 'link')),
  constraint sales_returns_method_check
    check (refund > 0 or refund_method is null),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (shop_id, document_id)
    references public.sales_documents (shop_id, id) on delete cascade
);
create index sales_returns_document_idx
  on public.sales_returns (shop_id, document_id);

create table public.sales_return_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  return_id uuid not null references public.sales_returns (id) on delete cascade,
  document_id uuid not null,
  product_id uuid not null,
  qty numeric(12, 3) not null check (qty > 0 and qty <> 'NaN'),
  unique (return_id, product_id),
  foreign key (shop_id, document_id)
    references public.sales_documents (shop_id, id) on delete cascade,
  foreign key (shop_id, product_id) references public.products (shop_id, id)
);
create index sales_return_lines_document_idx
  on public.sales_return_lines (shop_id, document_id);

alter table public.sales_returns enable row level security;
alter table public.sales_return_lines enable row level security;
revoke all on public.sales_returns, public.sales_return_lines
  from anon, authenticated;
grant select on public.sales_returns, public.sales_return_lines to authenticated;
-- If I may see the sale (its own policy applies here too, D4), I may see what
-- came back of it.
create policy sales_returns_select_with_document on public.sales_returns
  for select to authenticated
  using (
    exists (
      select 1 from public.sales_documents d
      where d.id = sales_returns.document_id
    )
  );
create policy sales_return_lines_select_with_document
  on public.sales_return_lines
  for select to authenticated
  using (
    exists (
      select 1 from public.sales_documents d
      where d.id = sales_return_lines.document_id
    )
  );

-- ---------------------------------------------------------------------------
-- Helpers, only for the functions below.
-- ---------------------------------------------------------------------------

-- What was paid for an invoice and not given back (amountPaid in pricing.ts).
create function private.invoice_paid(p_invoice_id uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(
    sum(case direction when 'in' then amount else -amount end), 0
  )
  from public.payments
  where document_id = p_invoice_id;
$$;

-- What the returns until now took off it.
create function private.invoice_returned(p_invoice_id uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(amount), 0)
  from public.sales_returns
  where document_id = p_invoice_id;
$$;

-- What everything that came back is worth, p_lines too: its share of the total
-- (returnedValue in pricing.ts is the same math; change both together).
-- Counted for all the returns together, so the last one gets the piastres
-- that don't divide, and all of them add up to the total exactly.
-- div(2 * a + b, 2 * b) is a / b rounded, half up, with no lost digits.
create function private.returned_value(p_invoice_id uuid, p_lines jsonb)
returns numeric
language sql
stable
set search_path = ''
as $$
  select case
    when sum(l.line_total) = 0 then 0
    else div(
      2 * min(d.total)::numeric
        * sum(div(2 * l.line_total * coalesce(r.qty, 0) + l.qty, 2 * l.qty))
        + sum(l.line_total),
      2 * sum(l.line_total)
    )
  end
  from public.sales_lines l
  join public.sales_documents d on d.id = l.document_id
  left join (
    select product_id, sum(qty) as qty
    from (
      select product_id, qty
      from public.sales_return_lines
      where document_id = p_invoice_id
      union all
      select product_id, qty
      from jsonb_to_recordset(p_lines) as n (product_id uuid, qty numeric)
    ) back
    group by product_id
  ) r on r.product_id = l.product_id
  where l.document_id = p_invoice_id;
$$;

-- ---------------------------------------------------------------------------
-- return_sale: items of a posted invoice come back.
--   p_id:            made by the app: sent twice, saved once.
--   p_lines:         [{product_id, qty}], never more than was sold and not
--                    returned yet.
--   p_refund_method: how the money goes back; null = it stays on the
--                    customer's account (a walk-in has none).
--   p_refund:        the money to give back, as the screen said it. Something
--                    else by now (a payment, another return)? Then nothing is
--                    saved: the cash in their hand would be wrong.
-- Whoever sees the sale may do it: a cashier their own, owner and manager all.
-- ---------------------------------------------------------------------------
create function public.return_sale(
  p_shop_id uuid,
  p_id uuid,
  p_invoice_id uuid,
  p_lines jsonb,
  p_reason text,
  p_refund_method text,
  p_refund bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Locked: returns, payments and a cancel go one after the other.
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_invoice_id);
  v_old public.sales_returns;
  v_line record;
  v_left numeric; -- to pay, before this return; below 0 = on their account
  v_amount bigint;
  v_refund bigint;
begin
  if p_id is null or p_refund is null
    or p_reason is null
    or p_reason not in ('faulty', 'wrong_item', 'changed_mind', 'other')
    or p_refund_method not in ('cash', 'card', 'wallet', 'bank', 'link') then
    raise exception 'sale_return_invalid' using errcode = '22023';
  end if;
  if p_refund = 0 then
    p_refund_method := null;
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'sale_lines_invalid' using errcode = '22023';
  end if;
  -- The same rules as a sale's lines, and every product is on the invoice.
  if jsonb_array_length(p_lines) not between 1 and 200
    or exists (
      select 1
      from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
      where l.product_id is null or l.qty is null or l.qty = 'NaN' or l.qty <= 0
        or l.qty > 999999999 or l.qty <> round(l.qty, 3)
        or not exists (
          select 1 from public.sales_lines s
          where s.document_id = p_invoice_id and s.product_id = l.product_id
        )
    )
    or (
      select count(*) <> count(distinct l.product_id)
      from jsonb_to_recordset(p_lines) as l (product_id uuid)
    ) then
    raise exception 'sale_lines_invalid' using errcode = '22023';
  end if;

  select * into v_old from public.sales_returns where id = p_id;
  if found then
    if v_old.document_id = p_invoice_id and v_old.reason = p_reason
      and v_old.refund = p_refund
      and v_old.refund_method is not distinct from p_refund_method
      and not exists (
        select 1
        from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
        full join (
          select product_id, qty from public.sales_return_lines
          where return_id = p_id
        ) o on o.product_id = l.product_id and o.qty = l.qty
        where l.product_id is null or o.product_id is null
      ) then
      return; -- sent again after a lost answer
    end if;
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;
  if v_doc.type <> 'invoice' or v_doc.status <> 'posted' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
    join public.sales_lines s
      on s.document_id = p_invoice_id and s.product_id = l.product_id
    where s.unit in ('piece', 'box') and l.qty <> trunc(l.qty)
  ) then
    raise exception 'sale_whole_units_only' using errcode = 'P0001';
  end if;
  select s.product_id, s.qty - coalesce(r.qty, 0) as max into v_line
  from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
  join public.sales_lines s
    on s.document_id = p_invoice_id and s.product_id = l.product_id
  left join (
    select product_id, sum(qty) as qty
    from public.sales_return_lines
    where document_id = p_invoice_id
    group by product_id
  ) r on r.product_id = s.product_id
  where l.qty > s.qty - coalesce(r.qty, 0)
  order by s.position
  limit 1;
  if found then
    raise exception 'sale_return_too_many' using
      errcode = 'P0001',
      detail = json_build_object(
        'productId', v_line.product_id, 'max', v_line.max::float8
      )::text;
  end if;

  v_left := v_doc.total - private.invoice_returned(p_invoice_id)
    - private.invoice_paid(p_invoice_id);
  v_amount := private.returned_value(p_invoice_id, p_lines)
    - private.invoice_returned(p_invoice_id);
  -- First off what is still owed for this invoice. Only the rest was paid
  -- (refundDue in pricing.ts).
  v_refund := greatest(0, least(v_amount, v_amount - v_left));
  if v_refund <> p_refund then
    raise exception 'sale_refund_changed' using errcode = 'P0001';
  end if;
  if v_refund > 0 and p_refund_method is null and v_doc.contact_id is null then
    raise exception 'sale_customer_required' using errcode = 'P0001';
  end if;

  perform private.lock_sale_products(p_shop_id, p_invoice_id);
  begin
    insert into public.sales_returns
      (id, shop_id, document_id, reason, amount, refund, refund_method,
       created_by)
    values (
      p_id, p_shop_id, p_invoice_id, p_reason, v_amount, v_refund,
      p_refund_method, auth.uid()
    );
  exception when unique_violation then
    -- A return of another sale took this id a moment ago.
    raise exception 'sale_locked' using errcode = 'P0001';
  end;
  insert into public.sales_return_lines
    (shop_id, return_id, document_id, product_id, qty)
  select p_shop_id, p_id, p_invoice_id, l.product_id, l.qty
  from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric);
  insert into public.stock_movements
    (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
  select p_shop_id, s.product_id, l.qty, 'returned', 'sale', p_invoice_id,
    auth.uid()
  from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
  join public.sales_lines s
    on s.document_id = p_invoice_id and s.product_id = l.product_id
  order by s.position;

  if v_doc.contact_id is not null and v_amount > 0 then
    insert into public.contact_ledger
      (shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by)
    values (
      p_shop_id, v_doc.contact_id, -v_amount, 'return', 'return', p_id,
      auth.uid()
    );
  end if;
  if p_refund_method is not null then
    perform private.record_payment(
      v_doc, gen_random_uuid(), 'out', p_refund_method, v_refund, null
    );
  end if;
end;
$$;
revoke execute on function public.return_sale(uuid, uuid, uuid, jsonb, text, text, bigint) from public, anon;
grant execute on function public.return_sale(uuid, uuid, uuid, jsonb, text, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- add_invoice_payment: as before, but what came back is not left to pay.
-- ---------------------------------------------------------------------------
create or replace function public.add_invoice_payment(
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
  if p_amount > v_doc.total - private.invoice_returned(p_invoice_id)
    - private.invoice_paid(p_invoice_id) then
    raise exception 'sale_payment_too_big' using errcode = 'P0001';
  end if;
  perform private.record_payment(
    v_doc, p_id, 'in', p_method, p_amount, p_received
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_sale: as before, but not after a return: its stock and money are
-- partly back already. Return the rest instead.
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
  if exists (select 1 from public.sales_returns where document_id = p_id) then
    raise exception 'sale_has_returns' using errcode = 'P0001';
  end if;

  if v_doc.status = 'pending' then
    perform private.close_request(v_doc, 'withdrawn');
    return;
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
