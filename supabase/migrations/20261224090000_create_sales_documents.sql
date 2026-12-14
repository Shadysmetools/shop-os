-- T-SAL-1: quotations, orders and invoices (PRD 04).
--
--   quotation Q-0001 --confirm--> order SO-0001 --invoice--> invoice INV-0001
--
-- Each step makes a NEW document with its own number and a copy of the lines.
-- Nobody writes to these tables directly: the functions below check who is
-- asking and do each step in one transaction (all of it, or nothing).
--
-- Left for later tickets: reserving stock (SAL-2), payments and the
-- customer's balance (SAL-4), discounts (SAL-5), returns (SAL-6).

-- ---------------------------------------------------------------------------
-- The last number used, per shop and type. A row, not a sequence: a sequence
-- is shared by all shops and leaves gaps when something fails.
-- ---------------------------------------------------------------------------
create table public.doc_counters (
  shop_id uuid not null references public.shops (id) on delete cascade,
  doc_type text not null check (doc_type in ('quotation', 'order', 'invoice')),
  last_number bigint not null check (last_number > 0),
  primary key (shop_id, doc_type)
);

create table public.sales_documents (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  type text not null,
  number text not null,
  status text not null,
  -- null = a walk-in customer (the quick sale, SAL-3).
  contact_id uuid,
  -- A copy: an old invoice keeps the name it was made with.
  contact_name text,
  -- The quotation an order came from, the order an invoice came from.
  source_id uuid,
  -- Piastres. At most 10 billion EGP, so it's exact in JavaScript.
  total bigint not null check (total between 0 and 1000000000000),
  -- The seller: who made the quotation. The order and the invoice keep them,
  -- so a cashier still sees a sale the owner confirmed (D4).
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  constraint sales_documents_status_check check (
    (type = 'quotation' and status in ('draft', 'converted', 'cancelled'))
    or (type = 'order' and status in ('confirmed', 'invoiced', 'cancelled'))
    or (type = 'invoice' and status in ('posted', 'cancelled'))
  ),
  unique (shop_id, type, number),
  unique (shop_id, id),
  -- Only a contact and a document of its own shop.
  foreign key (shop_id, contact_id) references public.contacts (shop_id, id),
  foreign key (shop_id, source_id) references public.sales_documents (shop_id, id)
);

-- The list: one type, newest first.
create index sales_documents_shop_type_created_idx
  on public.sales_documents (shop_id, type, created_at desc, id);
-- "What was made from this one?"
create index sales_documents_source_idx
  on public.sales_documents (shop_id, source_id) where source_id is not null;
-- The last guard against a double sale: one order per quotation, one live
-- invoice per order.
create unique index sales_documents_one_order_idx
  on public.sales_documents (source_id) where type = 'order';
create unique index sales_documents_one_invoice_idx
  on public.sales_documents (source_id)
  where type = 'invoice' and status <> 'cancelled';

create table public.sales_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  document_id uuid not null,
  position int not null,
  product_id uuid not null,
  -- Copies of the product when it was quoted: if its name or price changes
  -- later, this document doesn't.
  name_ar text,
  name_en text,
  unit text not null check (unit in ('piece', 'box', 'kg', 'liter')),
  qty numeric(12, 3) not null check (qty > 0 and qty <> 'NaN'),
  unit_price bigint not null check (unit_price >= 0),
  line_total bigint not null check (line_total between 0 and 1000000000000),
  -- What it cost when it was sold, for profit reports. Only on an invoice.
  -- Logged-in users can't read it (a cashier must not, T-INV-8).
  unit_cost bigint check (unit_cost >= 0),
  constraint sales_lines_math_check check (line_total = round(qty * unit_price)),
  unique (document_id, product_id),
  foreign key (shop_id, document_id)
    references public.sales_documents (shop_id, id) on delete cascade,
  foreign key (shop_id, product_id) references public.products (shop_id, id)
);

comment on function private.stock_movement_name() is
  'Shared by stock_movements, contact_ledger, contact_notes and sales_documents: use only created_by and created_by_name here.';
-- Only a quotation looks the name up. An order or an invoice copies it from
-- the document before (copy_sale): the seller's account may be gone by then.
create trigger sales_documents_name
  before insert on public.sales_documents
  for each row when (new.source_id is null)
  execute function private.stock_movement_name();

-- ---------------------------------------------------------------------------
-- The allowed status changes. The same list is in
-- src/lib/sales/sales-status.ts: change both together.
-- ---------------------------------------------------------------------------
create function private.sales_move_allowed(p_type text, p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_type, p_from, p_to) in (
    ('quotation', 'draft', 'converted'),
    ('quotation', 'draft', 'cancelled'),
    ('order', 'confirmed', 'invoiced'),
    ('order', 'confirmed', 'cancelled'),
    -- Its invoice was cancelled: it can be invoiced again.
    ('order', 'invoiced', 'confirmed'),
    ('invoice', 'posted', 'cancelled')
  );
$$;

-- These two triggers hold for everyone, the functions of later tickets too:
-- no jump between statuses, and only a draft can be edited. (Security
-- definer: they must see the document whoever is writing.)
create function private.guard_sales_document()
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
    )) then
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger sales_documents_guard
  before update on public.sales_documents
  for each row execute function private.guard_sales_document();

-- A document is never deleted, only cancelled: its number would be missing
-- and its stock movements would point to nothing. Only with its whole shop.
create function private.keep_sales_document()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.shops where id = old.shop_id) then
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;
  return old;
end;
$$;
create trigger sales_documents_keep
  before delete on public.sales_documents
  for each row execute function private.keep_sales_document();

create function private.guard_sales_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.sales_documents d
    -- When a whole shop is deleted, its row is already gone here: let its
    -- lines go too.
    join public.shops s on s.id = d.shop_id
    where (
        (tg_op <> 'INSERT' and d.id = old.document_id)
        or (tg_op <> 'DELETE' and d.id = new.document_id)
      )
      and d.status <> 'draft'
      -- A new order or invoice gets its lines in the transaction that makes
      -- it (now() is the time that transaction started).
      and not (tg_op = 'INSERT' and d.created_at = now())
  ) then
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger sales_lines_guard
  before insert or update or delete on public.sales_lines
  for each row execute function private.guard_sales_line();

-- ---------------------------------------------------------------------------
-- RLS. Owner and manager read every sale of the shop; a cashier only their
-- own (D4). Nobody writes directly.
-- ---------------------------------------------------------------------------
alter table public.doc_counters enable row level security;
alter table public.sales_documents enable row level security;
alter table public.sales_lines enable row level security;
revoke all on public.doc_counters, public.sales_documents, public.sales_lines
  from anon, authenticated;
grant select on public.doc_counters, public.sales_documents to authenticated;
-- Everything except unit_cost. A NEW column needs its own grant.
grant select (
  id, shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
  unit_price, line_total
) on public.sales_lines to authenticated;

create policy doc_counters_select_if_manager on public.doc_counters
  for select to authenticated
  using (private.has_role(shop_id, '{owner,manager}'));

create policy sales_documents_select_own_or_manager on public.sales_documents
  for select to authenticated
  using (
    private.has_role(shop_id, '{owner,manager}')
    or (created_by = (select auth.uid()) and private.is_member(shop_id))
  );

-- If I may see the document (the policy above applies here too), I may see
-- its lines.
create policy sales_lines_select_with_document on public.sales_lines
  for select to authenticated
  using (
    exists (
      select 1 from public.sales_documents d
      where d.id = sales_lines.document_id
    )
  );

-- ---------------------------------------------------------------------------
-- Helpers, only for the functions below. Those run as their owner, because
-- the caller has no write rights, so they check everything themselves.
-- Errors are message keys the app turns into a friendly sentence.
-- ---------------------------------------------------------------------------

-- The next number, like INV-0001. The counter row stays locked until the
-- transaction ends, so two sales at once wait for each other; if one fails,
-- its number is given back. After 9999 it just gets longer.
create function private.next_sales_number(p_shop_id uuid, p_type text)
returns text
language sql
set search_path = ''
as $$
  insert into public.doc_counters as c (shop_id, doc_type, last_number)
  values (p_shop_id, p_type, 1)
  on conflict (shop_id, doc_type)
    do update set last_number = c.last_number + 1
  returning
    case p_type when 'quotation' then 'Q-' when 'order' then 'SO-' else 'INV-' end
    || lpad(c.last_number::text, greatest(4, length(c.last_number::text)), '0');
$$;

-- The document, locked, if the caller may work on it. Another shop's, or
-- another cashier's, looks exactly like one that doesn't exist.
create function private.lock_sale(p_shop_id uuid, p_id uuid)
returns public.sales_documents
language plpgsql
set search_path = ''
as $$
declare
  v_doc public.sales_documents;
begin
  select * into v_doc
  from public.sales_documents
  where id = p_id and shop_id = p_shop_id
    and private.is_member(p_shop_id)
    and (
      private.has_role(p_shop_id, '{owner,manager}')
      or created_by = auth.uid()
    )
  for update;
  if not found then
    raise exception 'sale_not_found' using errcode = 'PT404';
  end if;
  return v_doc;
end;
$$;

-- A new document made from another one, with the same lines.
create function private.copy_sale(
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
     created_by, created_by_name)
  values (
    p_from.shop_id, p_type, private.next_sales_number(p_from.shop_id, p_type),
    p_status, p_from.contact_id, p_from.contact_name, p_from.id, p_from.total,
    p_from.created_by, p_from.created_by_name
  )
  returning id into v_id;

  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, line_total, unit_cost)
  select
    l.shop_id, v_id, l.position, l.product_id, l.name_ar, l.name_en, l.unit,
    l.qty, l.unit_price, l.line_total,
    case when p_type = 'invoice' then coalesce(c.cost_price, 0) end
  from public.sales_lines l
  left join public.product_costs c on c.product_id = l.product_id
  where l.document_id = p_from.id;
  return v_id;
end;
$$;

-- Lock a document's products, as adjust_stock does, so nobody else sells the
-- same last piece. Always in the same order, so two sales can't each hold
-- what the other one waits for. "No key update" is enough for that (and it
-- also waits for adjust_stock), and lets a quotation with the same products be
-- saved meanwhile: with a full lock the two could block each other.
create function private.lock_sale_products(p_shop_id uuid, p_document_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform 1
  from public.products
  where shop_id = p_shop_id and id in (
    select product_id from public.sales_lines where document_id = p_document_id
  )
  order by id
  for no key update;
end;
$$;

-- ---------------------------------------------------------------------------
-- save_quotation: add a draft, or change it. The app makes the id, so the
-- same request twice saves one quotation. p_lines: [{product_id, qty}], in
-- order. The price is the product's: the browser doesn't send one. A line
-- that was already there keeps the price it was quoted with.
-- ---------------------------------------------------------------------------
create function public.save_quotation(
  p_shop_id uuid,
  p_id uuid,
  p_contact_id uuid,
  p_lines jsonb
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
       unit_price, line_total)
    select
      p_shop_id, p_id, l.position, p.id, p.name_ar, p.name_en, p.unit, l.qty,
      p.sale_price, round(l.qty * p.sale_price)
    from rows from (
      jsonb_to_recordset(p_lines) as (product_id uuid, qty numeric)
    ) with ordinality as l (product_id, qty, position)
    join public.products p on p.shop_id = p_shop_id and p.id = l.product_id
    where p.is_active or exists (
      select 1 from public.sales_lines o
      where o.document_id = p_id and o.product_id = p.id
    )
    on conflict (document_id, product_id) do update set
      position = excluded.position,
      qty = excluded.qty,
      line_total = round(excluded.qty * old_line.unit_price);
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

  select sum(line_total) into v_total
  from public.sales_lines
  where document_id = p_id;
  if v_total > 1000000000000 then
    raise exception 'sale_total_too_big' using errcode = 'P0001';
  end if;
  update public.sales_documents
  set contact_id = p_contact_id, contact_name = v_contact_name, total = v_total
  where id = p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- confirm_quotation: the customer said yes. Makes the order.
-- ---------------------------------------------------------------------------
create function public.confirm_quotation(p_shop_id uuid, p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_id);
begin
  if v_doc.type <> 'quotation' or v_doc.status <> 'draft' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  update public.sales_documents set status = 'converted' where id = p_id;
  return private.copy_sale(v_doc, 'order', 'confirmed');
end;
$$;

-- ---------------------------------------------------------------------------
-- create_sales_invoice: posts the invoice of a confirmed order and takes the
-- stock out, never below zero.
-- ---------------------------------------------------------------------------
create function public.create_sales_invoice(p_shop_id uuid, p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_order_id);
  v_short record;
  v_invoice uuid;
begin
  if v_doc.type <> 'order' or v_doc.status <> 'confirmed' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;

  perform private.lock_sale_products(p_shop_id, p_order_id);
  select l.product_id, coalesce(sum(m.qty), 0) as on_hand into v_short
  from public.sales_lines l
  left join public.stock_movements m
    on m.shop_id = l.shop_id and m.product_id = l.product_id
  where l.document_id = p_order_id
  group by l.product_id, l.position, l.qty
  having coalesce(sum(m.qty), 0) < l.qty
  order by l.position
  limit 1;
  if found then
    raise exception 'sale_not_enough_stock' using
      errcode = 'P0001',
      detail = json_build_object(
        'productId', v_short.product_id, 'available', v_short.on_hand
      )::text;
  end if;

  update public.sales_documents set status = 'invoiced' where id = p_order_id;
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
-- cancel_sale: a draft quotation, a confirmed order, or an invoice. An
-- invoice only by an owner or manager: its stock comes back with opposite
-- lines (rule 5) and its order can be invoiced again.
-- SAL-4: an invoice that was paid must not be cancelled like this.
-- ---------------------------------------------------------------------------
create function public.cancel_sale(p_shop_id uuid, p_id uuid)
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
  if v_doc.type = 'invoice' then
    perform private.lock_sale_products(p_shop_id, p_id);
    insert into public.stock_movements
      (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
    select shop_id, product_id, qty, 'sale', 'sale', p_id, auth.uid()
    from public.sales_lines
    where document_id = p_id
    order by position;
    update public.sales_documents set status = 'confirmed'
    where id = v_doc.source_id;
  end if;
end;
$$;

-- Logged-in users only (Supabase grants new functions to everyone).
revoke execute on function public.save_quotation(uuid, uuid, uuid, jsonb) from public, anon;
revoke execute on function public.confirm_quotation(uuid, uuid) from public, anon;
revoke execute on function public.create_sales_invoice(uuid, uuid) from public, anon;
revoke execute on function public.cancel_sale(uuid, uuid) from public, anon;
grant execute on function public.save_quotation(uuid, uuid, uuid, jsonb) to authenticated;
grant execute on function public.confirm_quotation(uuid, uuid) to authenticated;
grant execute on function public.create_sales_invoice(uuid, uuid) to authenticated;
grant execute on function public.cancel_sale(uuid, uuid) to authenticated;
