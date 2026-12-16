-- T-SAL-5: discounts, and the owner's approval (PRD 04 SAL-7, decision D1).
--
--   A discount is a % on a line, on the whole sale, or both.
--   Over 20% only the owner decides: anybody else's order waits as 'pending'.
--   It holds no stock and can't be invoiced until the owner approves it.
--
-- "Over 20%" looks at each line with the whole-sale discount in it, not at the
-- total: a free phone case in a big sale is a 100% discount too.

-- ---------------------------------------------------------------------------
-- The discounts, 2 decimals. 0 = none, like everything sold before this.
-- ---------------------------------------------------------------------------
alter table public.sales_documents
  add column discount_pct numeric(5, 2) not null default 0
    check (discount_pct between 0 and 100);
alter table public.sales_lines
  add column discount_pct numeric(5, 2) not null default 0
    check (discount_pct between 0 and 100);
grant select (discount_pct) on public.sales_lines to authenticated;

-- The same math as lineTotal in pricing.ts. (× 0.01 is exact; / 100 isn't.)
alter table public.sales_lines
  drop constraint sales_lines_math_check,
  add constraint sales_lines_math_check check (
    line_total = round(qty * unit_price * (100 - discount_pct) * 0.01)
  );

-- A new status for an order: it waits for the owner.
alter table public.sales_documents
  drop constraint sales_documents_status_check,
  add constraint sales_documents_status_check check (
    (type = 'quotation' and status in ('draft', 'converted', 'cancelled'))
    or (type = 'order'
      and status in ('pending', 'confirmed', 'invoiced', 'cancelled'))
    or (type = 'invoice' and status in ('posted', 'cancelled'))
  );

-- Still one order per quotation, but a cancelled one doesn't count: after a
-- "no" the same quotation is changed and tried again. (A confirmed order that
-- is cancelled leaves its quotation 'converted', so that one stays closed.)
drop index public.sales_documents_one_order_idx;
create unique index sales_documents_one_order_idx
  on public.sales_documents (source_id)
  where type = 'order' and status <> 'cancelled';

-- The badge: how many wait?
create index sales_documents_pending_idx
  on public.sales_documents (shop_id) where status = 'pending';

-- The same list is in src/lib/sales/sales-status.ts: change both together.
create or replace function private.sales_move_allowed(p_type text, p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_type, p_from, p_to) in (
    ('quotation', 'draft', 'converted'),
    ('quotation', 'draft', 'cancelled'),
    -- The owner said no to its discount, or it was taken back.
    ('quotation', 'converted', 'draft'),
    ('order', 'pending', 'confirmed'),
    ('order', 'pending', 'cancelled'),
    ('order', 'confirmed', 'invoiced'),
    ('order', 'confirmed', 'cancelled'),
    -- Its invoice was cancelled: it can be invoiced again.
    ('order', 'invoiced', 'confirmed'),
    ('invoice', 'posted', 'cancelled')
  );
$$;

-- As before, and the discount is fixed with the total.
create or replace function private.guard_sales_document()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> old.status
    and not private.sales_move_allowed(old.type, old.status, new.status) then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  if new.id <> old.id
    or new.shop_id <> old.shop_id
    or new.type <> old.type
    or new.number <> old.number
    or new.created_at <> old.created_at
    or new.source_id is distinct from old.source_id
    or new.created_by_name is distinct from old.created_by_name
    -- The seller only changes to null: their account was deleted.
    or (new.created_by is not null and new.created_by is distinct from old.created_by)
    or (old.status <> 'draft' and (
      new.contact_id is distinct from old.contact_id
      or new.contact_name is distinct from old.contact_name
      or new.total <> old.total
      or new.discount_pct <> old.discount_pct
    )) then
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who asked for a big discount, who decided, and when. Written only by the
-- functions below.
-- ---------------------------------------------------------------------------
create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  -- The order, or the owner's own quick sale.
  document_id uuid not null,
  reason text not null default 'discount_over_20'
    check (reason in ('discount_over_20')),
  -- The biggest discount in it, as it was decided on.
  discount_pct numeric not null check (discount_pct between 0 and 100),
  -- withdrawn: the seller took it back before the owner decided.
  status text not null
    check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  created_by uuid references auth.users (id) on delete set null, -- who asked
  created_by_name text,
  created_at timestamptz not null default now(),
  decided_by uuid references auth.users (id) on delete set null,
  decided_by_name text,
  decided_at timestamptz,
  constraint approvals_decided_check
    check ((status = 'pending') = (decided_at is null)),
  unique (document_id),
  foreign key (shop_id, document_id)
    references public.sales_documents (shop_id, id) on delete cascade
);

comment on function private.stock_movement_name() is
  'Shared by stock_movements, contact_ledger, contact_notes, sales_documents, payments and approvals: use only created_by and created_by_name here.';
create trigger approvals_name
  before insert on public.approvals
  for each row execute function private.stock_movement_name();

alter table public.approvals enable row level security;
revoke all on public.approvals from anon, authenticated;
-- Everything except the names (a cashier only gets first names: use
-- sale_approval). A NEW column needs its own grant.
grant select (
  id, shop_id, document_id, reason, discount_pct, status, created_by,
  created_at, decided_by, decided_at
) on public.approvals to authenticated;
-- If I may see the sale (D4), I may see its approval.
create policy approvals_select_with_document on public.approvals
  for select to authenticated
  using (
    exists (
      select 1 from public.sales_documents d
      where d.id = approvals.document_id
    )
  );

-- ---------------------------------------------------------------------------
-- Helpers, only for the functions below. pricing.ts has the same math.
-- ---------------------------------------------------------------------------
create function private.sale_line_total(p_qty numeric, p_price bigint, p_pct numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select round(p_qty * p_price * (100 - p_pct) * 0.01);
$$;

create function private.less_discount(p_amount numeric, p_pct numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select round(p_amount * (100 - p_pct) * 0.01);
$$;

-- What a line really loses: its own discount, then the whole-sale one.
create function private.effective_discount(p_line_pct numeric, p_sale_pct numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select 100 - (100 - p_line_pct) * (100 - p_sale_pct) * 0.01;
$$;

create function private.biggest_discount(p_document_id uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select max(private.effective_discount(l.discount_pct, d.discount_pct))
  from public.sales_lines l
  join public.sales_documents d on d.id = l.document_id
  where d.id = p_document_id;
$$;

-- D1. The same limit is in src/lib/sales/discount-policy.ts. Exactly 20 is
-- fine. Unknown: ask the owner.
create function private.discount_over_limit(p_pct numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_pct > 20, true);
$$;
create function private.discount_needs_owner(p_shop_id uuid, p_pct numeric)
returns boolean
language sql
stable
set search_path = ''
as $$
  select private.discount_over_limit(p_pct)
    and not private.has_role(p_shop_id, '{owner}');
$$;

-- 0 to 100 with at most 2 decimals, on the sale and on every line.
create function private.discounts_ok(p_lines jsonb, p_discount_pct numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_discount_pct between 0 and 100
      and p_discount_pct = round(p_discount_pct, 2),
    false
  ) and not exists (
    select 1
    from jsonb_to_recordset(p_lines) as l (discount_pct numeric)
    where not (l.discount_pct between 0 and 100)
      or l.discount_pct <> round(l.discount_pct, 2)
  );
$$;

create function private.full_name(p_user_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '')
  from auth.users u
  where u.id = p_user_id;
$$;

-- A big discount: waiting for the owner, or the owner's own, approved at once.
create function private.log_discount(
  p_shop_id uuid,
  p_document_id uuid,
  p_pct numeric,
  p_waits boolean
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not private.discount_over_limit(p_pct) then
    return;
  end if;
  insert into public.approvals
    (shop_id, document_id, discount_pct, status, created_by, decided_by,
     decided_by_name, decided_at)
  values (
    p_shop_id, p_document_id, p_pct,
    case when p_waits then 'pending' else 'approved' end, auth.uid(),
    case when not p_waits then auth.uid() end,
    case when not p_waits then private.full_name(auth.uid()) end,
    case when not p_waits then now() end
  );
end;
$$;

-- A waiting order that won't go on: the owner said no, or the seller took it
-- back. Its quotation is a draft again, to change and try once more. (It held
-- no stock.)
create function private.close_request(
  p_order public.sales_documents,
  p_status text
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.approvals
  set status = p_status, decided_by = auth.uid(),
    decided_by_name = private.full_name(auth.uid()), decided_at = now()
  where document_id = p_order.id;
  update public.sales_documents set status = 'cancelled' where id = p_order.id;
  update public.sales_documents set status = 'draft' where id = p_order.source_id;
end;
$$;

-- As before, and the discounts are copied too.
create or replace function private.copy_sale(
  p_from public.sales_documents,
  p_type text,
  p_status text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.sales_documents
    (shop_id, type, number, status, contact_id, contact_name, source_id, total,
     discount_pct, created_by, created_by_name)
  values (
    p_from.shop_id, p_type, private.next_sales_number(p_from.shop_id, p_type),
    p_status, p_from.contact_id, p_from.contact_name, p_from.id, p_from.total,
    p_from.discount_pct, p_from.created_by, p_from.created_by_name
  )
  returning id into v_id;

  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, discount_pct, line_total, unit_cost)
  select
    l.shop_id, v_id, l.position, l.product_id, l.name_ar, l.name_en, l.unit,
    l.qty, l.unit_price, l.discount_pct, l.line_total,
    case when p_type = 'invoice' then coalesce(c.cost_price, 0) end
  from public.sales_lines l
  left join public.product_costs c on c.product_id = l.product_id
  where l.document_id = p_from.id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- save_quotation: as before, with discounts: p_lines may have a discount_pct,
-- p_discount_pct is for the whole sale. Replaced, not added: two functions
-- with this name would confuse the API. The app that is running meanwhile
-- calls it without the new parameter.
-- ---------------------------------------------------------------------------
drop function public.save_quotation(uuid, uuid, uuid, jsonb);
create function public.save_quotation(
  p_shop_id uuid,
  p_id uuid,
  p_contact_id uuid,
  p_lines jsonb,
  p_discount_pct numeric default 0
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents;
  v_contact_name text;
  v_count int;
  v_total numeric;
begin
  if not private.is_member(p_shop_id) then
    raise exception 'sale_not_found' using errcode = 'PT404';
  end if;
  if p_id is null or jsonb_typeof(p_lines) is distinct from 'array' then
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

  if not private.discounts_ok(p_lines, p_discount_pct) then
    raise exception 'sale_discount_invalid' using errcode = '22023';
  end if;

  if not exists (select 1 from public.sales_documents where id = p_id) then
    begin
      insert into public.sales_documents
        (id, shop_id, type, number, status, total, created_by)
      values (
        p_id, p_shop_id, 'quotation',
        private.next_sales_number(p_shop_id, 'quotation'), 'draft', 0, auth.uid()
      );
    exception when unique_violation then
      -- The same request, sent twice at the same moment: the other one saved
      -- it first. This number isn't used up; go on and find that one below.
      null;
    end;
  end if;
  v_doc := private.lock_sale(p_shop_id, p_id);
  if v_doc.type <> 'quotation' or v_doc.status <> 'draft' then
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;

  -- An archived contact or product can't be picked, but one that was already
  -- on the quotation may stay.
  select name into v_contact_name
  from public.contacts
  where shop_id = p_shop_id and id = p_contact_id
    and (is_active or id = v_doc.contact_id);
  if not found then
    raise exception 'sale_contact_not_found' using errcode = 'P0001';
  end if;

  delete from public.sales_lines
  where document_id = p_id
    and product_id not in (
      select l.product_id
      from jsonb_to_recordset(p_lines) as l (product_id uuid)
    );
  begin
    insert into public.sales_lines as old_line
      (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
       unit_price, discount_pct, line_total)
    select
      p_shop_id, p_id, l.position, p.id, p.name_ar, p.name_en, p.unit, l.qty,
      p.sale_price, coalesce(l.discount_pct, 0),
      private.sale_line_total(l.qty, p.sale_price, coalesce(l.discount_pct, 0))
    from rows from (
      jsonb_to_recordset(p_lines)
        as (product_id uuid, qty numeric, discount_pct numeric)
    ) with ordinality as l (product_id, qty, discount_pct, position)
    join public.products p on p.shop_id = p_shop_id and p.id = l.product_id
    where p.is_active or exists (
      select 1 from public.sales_lines o
      where o.document_id = p_id and o.product_id = p.id
    )
    on conflict (document_id, product_id) do update set
      position = excluded.position,
      qty = excluded.qty,
      discount_pct = excluded.discount_pct,
      line_total = private.sale_line_total(
        excluded.qty, old_line.unit_price, excluded.discount_pct
      );
    get diagnostics v_count = row_count;
  exception when check_violation or numeric_value_out_of_range then
    raise exception 'sale_total_too_big' using errcode = 'P0001';
  end;
  if v_count <> jsonb_array_length(p_lines) then
    raise exception 'sale_product_not_found' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.sales_lines
    where document_id = p_id and unit in ('piece', 'box') and qty <> trunc(qty)
  ) then
    raise exception 'sale_whole_units_only' using errcode = 'P0001';
  end if;

  select private.less_discount(sum(line_total), p_discount_pct) into v_total
  from public.sales_lines
  where document_id = p_id;
  if v_total > 1000000000000 then
    raise exception 'sale_total_too_big' using errcode = 'P0001';
  end if;
  update public.sales_documents
  set contact_id = p_contact_id, contact_name = v_contact_name, total = v_total,
    discount_pct = p_discount_pct
  where id = p_id;
end;
$$;
revoke execute on function public.save_quotation(uuid, uuid, uuid, jsonb, numeric) from public, anon;
grant execute on function public.save_quotation(uuid, uuid, uuid, jsonb, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- confirm_quotation: as before. A discount over 20% that isn't the owner's
-- makes an order that waits, and holds nothing yet.
-- ---------------------------------------------------------------------------
create or replace function public.confirm_quotation(p_shop_id uuid, p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_id);
  v_pct numeric;
  v_waits boolean;
  v_order uuid;
begin
  if v_doc.type <> 'quotation' or v_doc.status <> 'draft' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  perform private.lock_sale_products(p_shop_id, p_id);
  perform private.check_sale_stock(p_id, true);

  v_pct := private.biggest_discount(p_id);
  v_waits := private.discount_needs_owner(p_shop_id, v_pct);
  update public.sales_documents set status = 'converted' where id = p_id;
  v_order := private.copy_sale(
    v_doc, 'order', case when v_waits then 'pending' else 'confirmed' end
  );
  if not v_waits then
    perform private.hold_order_stock(v_order);
  end if;
  perform private.log_discount(p_shop_id, v_order, v_pct, v_waits);
  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- decide_discount: the owner, and nobody else. Yes: the order is confirmed and
-- holds its stock, if it's still there. No: see close_request.
-- ---------------------------------------------------------------------------
create function public.decide_discount(
  p_shop_id uuid,
  p_order_id uuid,
  p_approve boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_order_id);
begin
  if not private.has_role(p_shop_id, '{owner}') then
    raise exception 'sale_owner_only' using errcode = '42501';
  end if;
  if v_doc.status <> 'pending' or p_approve is null then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  if not p_approve then
    perform private.close_request(v_doc, 'rejected');
    return p_order_id;
  end if;

  perform private.lock_sale_products(p_shop_id, p_order_id);
  perform private.check_sale_stock(p_order_id, true);
  update public.sales_documents set status = 'confirmed' where id = p_order_id;
  perform private.hold_order_stock(p_order_id);
  update public.approvals
  set status = 'approved', decided_by = auth.uid(),
    decided_by_name = private.full_name(auth.uid()), decided_at = now()
  where document_id = p_order_id;
  return p_order_id;
end;
$$;
revoke execute on function public.decide_discount(uuid, uuid, boolean) from public, anon;
grant execute on function public.decide_discount(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- cancel_sale: as before, and a waiting order can be taken back.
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

-- ---------------------------------------------------------------------------
-- quick_sale: as before, with discounts. p_total is what the customer was
-- told, so with the discounts in it. Over 20% it's refused, unless it's the
-- owner's own: the money must not be taken before the owner has seen it.
-- ---------------------------------------------------------------------------
drop function public.quick_sale(uuid, uuid, jsonb, bigint, uuid, jsonb, boolean);
create function public.quick_sale(
  p_shop_id uuid,
  p_id uuid,
  p_lines jsonb,
  p_total bigint,
  p_contact_id uuid default null,
  p_payments jsonb default null,
  p_over_limit_ok boolean default false,
  p_discount_pct numeric default 0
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
  v_pct numeric;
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

  if not private.discounts_ok(p_lines, p_discount_pct) then
    raise exception 'sale_discount_invalid' using errcode = '22023';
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
      and v_old.discount_pct = p_discount_pct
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
      from jsonb_to_recordset(p_lines)
        as l (product_id uuid, qty numeric, discount_pct numeric)
      full join (
        select product_id, qty, discount_pct
        from public.sales_lines where document_id = p_id
      ) o on o.product_id = l.product_id and o.qty = l.qty
        and o.discount_pct = coalesce(l.discount_pct, 0)
      where l.product_id is null or o.product_id is null
    ) then
      return p_id;
    end if;
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;

  select
    count(*),
    bool_or(p.unit in ('piece', 'box') and l.qty <> trunc(l.qty)),
    private.less_discount(
      sum(private.sale_line_total(
        l.qty, p.sale_price, coalesce(l.discount_pct, 0)
      )),
      p_discount_pct
    ),
    jsonb_agg(
      jsonb_build_object('productId', p.id, 'unitPrice', p.sale_price)
      order by l.position
    )
  into v_count, v_halves, v_total, v_prices
  from rows from (
    jsonb_to_recordset(p_lines)
      as (product_id uuid, qty numeric, discount_pct numeric)
  ) with ordinality as l (product_id, qty, discount_pct, position)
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

  -- Nobody can take the money before the owner has seen it (D1).
  select max(private.effective_discount(
    coalesce(l.discount_pct, 0), p_discount_pct
  )) into v_pct
  from jsonb_to_recordset(p_lines) as l (discount_pct numeric);
  if private.discount_needs_owner(p_shop_id, v_pct) then
    raise exception 'sale_needs_approval' using errcode = 'P0001';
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
       discount_pct, created_by)
    values (
      p_id, p_shop_id, 'invoice',
      private.next_sales_number(p_shop_id, 'invoice'), 'posted', p_contact_id,
      v_contact_name, v_total, p_discount_pct, auth.uid()
    )
    returning * into v_invoice;
  exception when unique_violation then
    -- Another sale took this id a moment ago.
    raise exception 'sale_locked' using errcode = 'P0001';
  end;
  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, discount_pct, line_total, unit_cost)
  select
    p_shop_id, p_id, l.position, p.id, p.name_ar, p.name_en, p.unit, l.qty,
    p.sale_price, coalesce(l.discount_pct, 0),
    private.sale_line_total(l.qty, p.sale_price, coalesce(l.discount_pct, 0)),
    coalesce(c.cost_price, 0)
  from rows from (
    jsonb_to_recordset(p_lines)
      as (product_id uuid, qty numeric, discount_pct numeric)
  ) with ordinality as l (product_id, qty, discount_pct, position)
  join public.products p on p.shop_id = p_shop_id and p.id = l.product_id
  left join public.product_costs c on c.product_id = p.id;

  -- What confirmed orders hold isn't for sale (D3).
  perform private.check_sale_stock(p_id, true);
  perform private.deliver_invoice(p_id);
  perform private.log_discount(p_shop_id, p_id, v_pct, false);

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
revoke execute on function public.quick_sale(uuid, uuid, jsonb, bigint, uuid, jsonb, boolean, numeric) from public, anon;
grant execute on function public.quick_sale(uuid, uuid, jsonb, bigint, uuid, jsonb, boolean, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- sale_approval: the approval that matters for a document, or nothing.
--   an order or a quick sale: its own
--   an order's invoice:       the order's
--   a draft quotation:        the "no" that sent it back
-- Security definer, to read the names: a cashier gets the first name. So it
-- checks who may see the sale itself (D4).
-- ---------------------------------------------------------------------------
create function public.sale_approval(p_shop_id uuid, p_document_id uuid)
returns table (
  status text,
  discount_pct numeric,
  decided_at timestamptz,
  decided_by_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    a.status, a.discount_pct, a.decided_at,
    case
      when me.manages then a.decided_by_name
      -- First word, splitting on ANY space, as in contact_statement.
      else nullif(
        (regexp_split_to_array(
          btrim(regexp_replace(
            a.decided_by_name,
            '[[:space:]' || chr(160) || chr(8203) || chr(12288) || ']+',
            ' ',
            'g'
          )),
          ' '
        ))[1],
        ''
      )
    end
  from public.sales_documents d
  cross join (
    select private.has_role(p_shop_id, '{owner,manager}') as manages
  ) me
  cross join lateral (
    select x.*
    from public.approvals x
    join public.sales_documents o on o.id = x.document_id
    where o.shop_id = d.shop_id and (
      o.id = d.id
      or (d.type = 'invoice' and o.id = d.source_id)
      or (d.type = 'quotation' and d.status = 'draft' and o.source_id = d.id)
    )
    order by x.created_at desc
    limit 1
  ) a
  where d.id = p_document_id and d.shop_id = p_shop_id
    and a.status <> 'withdrawn'
    and (
      me.manages
      or (d.created_by = auth.uid() and private.is_member(p_shop_id))
    );
$$;
revoke execute on function public.sale_approval(uuid, uuid) from public, anon;
grant execute on function public.sale_approval(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- pending_approvals: the owner's list, the oldest first, with what each sale
-- costs the shop today. Only for an owner: anybody else gets nothing.
-- ---------------------------------------------------------------------------
create function public.pending_approvals(p_shop_id uuid)
returns table (
  order_id uuid,
  number text,
  contact_name text,
  seller_name text,
  created_at timestamptz,
  discount_pct numeric,
  subtotal numeric, -- before any discount
  total bigint,
  cost numeric -- null: a product has no cost price, so we can't say
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    d.id, d.number, d.contact_name, d.created_by_name, d.created_at,
    a.discount_pct, l.subtotal, d.total, l.cost
  from public.sales_documents d
  join public.approvals a on a.document_id = d.id
  cross join lateral (
    select
      sum(round(s.qty * s.unit_price)) as subtotal,
      case when bool_and(coalesce(c.cost_price, 0) > 0)
        then sum(round(s.qty * c.cost_price)) end as cost
    from public.sales_lines s
    left join public.product_costs c on c.product_id = s.product_id
    where s.document_id = d.id
  ) l
  where d.shop_id = p_shop_id and d.status = 'pending'
    and private.has_role(p_shop_id, '{owner}')
  order by d.created_at, d.id;
$$;
revoke execute on function public.pending_approvals(uuid) from public, anon;
grant execute on function public.pending_approvals(uuid) to authenticated;
