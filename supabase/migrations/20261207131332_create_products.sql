-- T-INV-1: products and categories (PRD 02, INV-1 and INV-2).
--
-- Everyone in the shop reads them. Owners and managers add and edit them
-- (products.manage in src/lib/permissions.ts). Nobody deletes a product:
-- old invoices point to it, so it is archived (is_active = false) instead.
-- Money is whole piastres (CLAUDE.md rule 4): 12.50 EGP is stored as 1250.

-- ---------------------------------------------------------------------------
-- categories
-- ---------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  -- Stored trimmed, so "Cases " can't sit next to "Cases".
  name text not null
    check (name = btrim(name, E' \t\r\n') and length(name) between 1 and 100),
  created_at timestamptz not null default now(),
  -- Two categories in one shop can't have the same name.
  unique (shop_id, name),
  -- Lets products point at (shop_id, id), so a product can only use a
  -- category of its own shop (see products.category_id below).
  unique (shop_id, id)
);

-- ---------------------------------------------------------------------------
-- products
-- ---------------------------------------------------------------------------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  -- Arabic and English names: at least one of them is filled in.
  name_ar text check (length(name_ar) <= 200),
  name_en text check (length(name_en) <= 200),
  -- Optional codes. Stored trimmed: barcode scanners add a space, Tab or
  -- Enter, and " A1" must not count as a different SKU from "A1".
  -- (btrim alone strips only spaces, so the other characters are listed.)
  sku text
    check (sku = btrim(sku, E' \t\r\n') and length(sku) between 1 and 50),
  barcode text
    check (barcode = btrim(barcode, E' \t\r\n') and length(barcode) between 1 and 50),
  category_id uuid,
  unit text not null default 'piece'
    check (unit in ('piece', 'box', 'kg', 'liter')),
  -- Piastres. bigint: whole numbers only, so 12.5 is refused.
  cost_price bigint not null default 0 check (cost_price >= 0),
  sale_price bigint not null default 0 check (sale_price >= 0),
  -- Below this, the product is "low stock" (T-INV-4). numeric: 2.5 kg is fine.
  min_stock numeric(12, 3) not null default 0 check (min_stock >= 0),
  -- false = archived: hidden from lists, kept for old invoices.
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint products_name_check check (
    length(btrim(coalesce(name_ar, ''), E' \t\r\n')) > 0
    or length(btrim(coalesce(name_en, ''), E' \t\r\n')) > 0
  ),
  -- Unique per shop, not across shops (PRD 02, INV-1): shop B may use the
  -- same SKU as shop A. Several products may have no SKU (null).
  unique (shop_id, sku),
  unique (shop_id, barcode),
  -- The category must belong to the same shop as the product.
  foreign key (shop_id, category_id) references public.categories (shop_id, id)
);

-- The unique (shop_id, sku) index already starts with shop_id, so lookups
-- by shop use it. This one is for "products in this category".
create index products_shop_id_category_id_idx
  on public.products (shop_id, category_id);

-- ---------------------------------------------------------------------------
-- RLS (ADR 0002): read = members, write = owner or manager, delete = nobody.
-- ---------------------------------------------------------------------------
alter table public.categories enable row level security;
alter table public.products enable row level security;
revoke all on public.categories, public.products from anon;
revoke truncate, references, trigger, delete
  on public.categories, public.products from authenticated;

-- Column grants: what a write may fill in. id and created_at always come
-- from the defaults, and a row can never move to another shop (shop_id is
-- not in the update list).
revoke insert, update on public.categories, public.products from authenticated;
grant insert (shop_id, name) on public.categories to authenticated;
grant update (name) on public.categories to authenticated;
grant insert (
  shop_id, name_ar, name_en, sku, barcode, category_id, unit,
  cost_price, sale_price, min_stock, is_active
) on public.products to authenticated;
grant update (
  name_ar, name_en, sku, barcode, category_id, unit,
  cost_price, sale_price, min_stock, is_active
) on public.products to authenticated;

create policy categories_select_if_member on public.categories
  for select to authenticated
  using (private.is_member(shop_id));

create policy categories_insert_by_manager on public.categories
  for insert to authenticated
  with check (private.has_role(shop_id, '{owner,manager}'));

create policy categories_update_by_manager on public.categories
  for update to authenticated
  using (private.has_role(shop_id, '{owner,manager}'))
  with check (private.has_role(shop_id, '{owner,manager}'));

create policy products_select_if_member on public.products
  for select to authenticated
  using (private.is_member(shop_id));

create policy products_insert_by_manager on public.products
  for insert to authenticated
  with check (private.has_role(shop_id, '{owner,manager}'));

create policy products_update_by_manager on public.products
  for update to authenticated
  using (private.has_role(shop_id, '{owner,manager}'))
  with check (private.has_role(shop_id, '{owner,manager}'));

-- Known gap (T-INV-1 plan, question 2): a cashier can read cost_price
-- through the API, because RLS hides rows, not columns. Close it before any
-- screen shows products to cashiers (T-INV-2).
