-- T-INV-3: the stock ledger (PRD 02, INV-4 to INV-6; CLAUDE.md rule 5).
--
-- Every stock change is one row here: "this product changed by +20, opening
-- stock", like a line on a bank statement. On hand = SUM(qty). Rows are
-- never changed or deleted: a mistake is fixed with a new, opposite row.
--
-- Nobody writes to the table directly. Every change goes through a database
-- function that locks the product, checks the rules (never below zero) and
-- then inserts. Today that is adjust_stock (opening + manual adjustments);
-- sales (SAL-2) and purchases (PUR-2) will add their own functions.

-- A movement points at (shop_id, product_id), so it can only use a product
-- of its own shop. That needs this unique pair on products.
alter table public.products add constraint products_shop_id_id_key unique (shop_id, id);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  product_id uuid not null,
  -- Signed: +20 in, -3 out. 3 decimals for kg and liter. Never 0, and
  -- never NaN ("not a number" is a valid numeric in Postgres; one NaN row
  -- would make the product's sum NaN forever).
  qty numeric(12, 3) not null check (qty <> 0 and qty <> 'NaN'),
  type text not null
    check (type in ('opening', 'sale', 'purchase', 'adjustment', 'returned')),
  -- Only a manual adjustment has a reason, and it must have one (INV-5).
  reason text check (reason in ('count', 'damaged', 'lost')),
  note text check (length(note) <= 200),
  -- What caused it, for later tickets: a sale (SAL-2), a purchase (PUR-2).
  ref_type text check (ref_type in ('sale', 'purchase')),
  ref_id uuid,
  -- Who did it. If the user account is ever deleted, the row stays.
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint stock_movements_reason_check2
    check ((type = 'adjustment') = (reason is not null)),
  constraint stock_movements_ref_check
    check ((ref_type is null) = (ref_id is null)),
  foreign key (shop_id, product_id) references public.products (shop_id, id)
);

-- "This product's movements, newest first" (history and on hand). Every
-- query below filters on shop_id AND product_id, so it can use this index.
create index stock_movements_shop_product_created_idx
  on public.stock_movements (shop_id, product_id, created_at);

-- ---------------------------------------------------------------------------
-- RLS: everyone in the shop reads. Nobody inserts, updates or deletes
-- directly: an insert would skip the below-zero check, and the ledger is
-- insert-only (only adjust_stock and later functions write).
-- ---------------------------------------------------------------------------
alter table public.stock_movements enable row level security;
revoke all on public.stock_movements from anon, authenticated;
grant select on public.stock_movements to authenticated;

create policy stock_movements_select_if_member on public.stock_movements
  for select to authenticated
  using (private.is_member(shop_id));

-- ---------------------------------------------------------------------------
-- stock_on_hand(product_id): the sum of its movements. Runs as the caller,
-- so RLS applies: another shop's product counts as 0.
-- ---------------------------------------------------------------------------
create function public.stock_on_hand(p_product_id uuid)
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(qty), 0)
  from public.stock_movements
  where shop_id = (select shop_id from public.products where id = p_product_id)
    and product_id = p_product_id;
$$;

-- ---------------------------------------------------------------------------
-- adjust_stock: opening stock or a manual adjustment, by an owner or manager.
-- Errors are message keys the app turns into a friendly sentence.
-- ---------------------------------------------------------------------------
create function public.adjust_stock(
  p_product_id uuid,
  p_type text,
  p_qty numeric,
  p_reason text default null,
  p_note text default null
)
returns uuid
language plpgsql
-- Runs as the function's owner: the caller has no insert right on the table.
-- So it checks everything itself, starting with who is calling.
security definer
set search_path = ''
as $$
declare
  v_product record;
  v_on_hand numeric;
  v_id uuid;
begin
  if p_type is null or p_type not in ('opening', 'adjustment') then
    raise exception 'stock_type_invalid' using errcode = '22023';
  end if;
  if p_qty is null or p_qty = 'NaN' or p_qty = 0 or p_qty <> round(p_qty, 3) then
    raise exception 'stock_qty_invalid' using errcode = '22023';
  end if;

  -- Lock the product row: a second change to the same product waits here
  -- until this one is saved, so two removals can't both see "20 left".
  select id, shop_id, unit into v_product
  from public.products
  where id = p_product_id
  for update;

  -- Another shop's product looks exactly like one that doesn't exist.
  -- (PT404 = PostgREST's code for "answer with HTTP 404".)
  if not found or not private.is_member(v_product.shop_id) then
    raise exception 'stock_product_not_found' using errcode = 'PT404';
  end if;
  if not private.has_role(v_product.shop_id, '{owner,manager}') then
    raise exception 'stock_not_allowed' using errcode = '42501';
  end if;

  if p_type = 'adjustment'
    and (p_reason is null or p_reason not in ('count', 'damaged', 'lost')) then
    raise exception 'stock_reason_required' using errcode = 'P0001';
  end if;
  if length(btrim(p_note, E' \t\r\n')) > 200 then
    raise exception 'stock_note_too_long' using errcode = 'P0001';
  end if;

  select coalesce(sum(qty), 0) into v_on_hand
  from public.stock_movements
  where shop_id = v_product.shop_id and product_id = p_product_id;

  -- Pieces and boxes stay whole. The RESULT is checked, not the change: a
  -- product that was sold by kg (2.5 on hand) and is now a "piece" can
  -- still be brought to 2 or 0.
  if v_product.unit in ('piece', 'box')
    and v_on_hand + p_qty <> trunc(v_on_hand + p_qty) then
    raise exception 'stock_whole_units_only' using errcode = 'P0001';
  end if;

  if p_type = 'opening' and exists (
    select 1 from public.stock_movements
    where shop_id = v_product.shop_id and product_id = p_product_id
  ) then
    raise exception 'stock_opening_exists' using errcode = 'P0001';
  end if;
  if v_on_hand + p_qty < 0 then
    raise exception 'stock_below_zero' using errcode = 'P0001';
  end if;

  insert into public.stock_movements
    (shop_id, product_id, qty, type, reason, note, created_by)
  values (
    v_product.shop_id, p_product_id, p_qty, p_type,
    case when p_type = 'adjustment' then p_reason end,
    nullif(btrim(p_note, E' \t\r\n'), ''),
    auth.uid()
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- stock_history: the product's movements, newest first, with the name of
-- who made each one: their full name from sign-up AND their email. Anyone
-- can rename themself (the name is theirs to edit), so the screen always
-- shows the email too: it can't be faked. Both live in auth.users, which users can't read, hence security definer:
-- it only answers for products of a shop you belong to.
-- ---------------------------------------------------------------------------
create function public.stock_history(p_product_id uuid, p_limit int default 50)
returns table (
  id uuid,
  type text,
  reason text,
  note text,
  qty numeric,
  created_at timestamptz,
  user_name text,
  user_email text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    m.id, m.type, m.reason, m.note, m.qty, m.created_at,
    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    u.email::text
  from public.stock_movements m
  left join auth.users u on u.id = m.created_by
  where m.shop_id = (select shop_id from public.products where id = p_product_id)
    and m.product_id = p_product_id
    and private.is_member(m.shop_id)
  order by m.created_at desc, m.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- Logged-in users only (Supabase grants new functions to everyone by default).
revoke execute on function public.stock_on_hand(uuid) from public, anon;
revoke execute on function public.adjust_stock(uuid, text, numeric, text, text) from public, anon;
revoke execute on function public.stock_history(uuid, int) from public, anon;
grant execute on function public.stock_on_hand(uuid) to authenticated;
grant execute on function public.adjust_stock(uuid, text, numeric, text, text) to authenticated;
grant execute on function public.stock_history(uuid, int) to authenticated;
