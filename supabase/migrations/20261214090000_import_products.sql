-- T-INV-5: import products from a CSV.
--
-- import_products(shop, rows): the app has already checked every row (the
-- same rules as the product form) and sends only the good ones. Here they
-- are saved in ONE transaction: the products, their costs, and an
-- "opening" stock movement for each one with stock. Any problem (say a SKU
-- someone added since the preview) and nothing is saved.
--
-- Set-based: one insert for all products, one for all movements, not one
-- request per row (2,000 rows in well under 30 seconds).
--
-- Runs as the function's owner: callers can't insert stock movements, so
-- the function checks who is calling first (owner or manager of the shop,
-- like adding a product).

create function public.import_products(p_shop_id uuid, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not private.has_role(p_shop_id, '{owner,manager}') then
    raise exception 'import_not_allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows) not between 1 and 5000 then
    raise exception 'import_rows_invalid (1 to 5000 rows)' using errcode = '22023';
  end if;

  -- Each row with a new product id, read once.
  drop table if exists pg_temp.import_rows;
  create temporary table import_rows on commit drop as
  select
    gen_random_uuid() as id,
    nullif(btrim(e.r ->> 'name_ar'), '') as name_ar,
    nullif(btrim(e.r ->> 'name_en'), '') as name_en,
    nullif(btrim(e.r ->> 'sku'), '') as sku,
    nullif(btrim(e.r ->> 'barcode'), '') as barcode,
    coalesce(e.r ->> 'unit', 'piece') as unit,
    (e.r ->> 'sale_price')::bigint as sale_price,
    coalesce((e.r ->> 'cost_price')::bigint, 0) as cost_price,
    coalesce((e.r ->> 'min_stock')::numeric, 0) as min_stock,
    coalesce((e.r ->> 'opening_stock')::numeric, 0) as opening_stock
  from jsonb_array_elements(p_rows) as e (r);

  -- Opening stock: never negative, at most 3 decimals, whole for pieces
  -- and boxes (the same rules as adjust_stock).
  if exists (
    select 1 from pg_temp.import_rows
    where opening_stock < 0 or opening_stock = 'NaN'
      or opening_stock <> round(opening_stock, 3)
      -- 'NaN' counts as bigger than every number in Postgres, so the
      -- products table's "min_stock >= 0" check would let it in.
      or min_stock = 'NaN'
  ) then
    raise exception 'import_opening_invalid' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_temp.import_rows
    where unit in ('piece', 'box') and opening_stock <> trunc(opening_stock)
  ) then
    raise exception 'import_opening_whole: pieces and boxes are whole'
      using errcode = '22023';
  end if;

  -- The products (the table's own checks still apply; a taken SKU or
  -- barcode stops everything with 23505 = HTTP 409). A trigger adds each
  -- product's cost row (0).
  insert into public.products
    (id, shop_id, name_ar, name_en, sku, barcode, unit, sale_price, min_stock)
  select id, p_shop_id, name_ar, name_en, sku, barcode, unit, sale_price, min_stock
  from pg_temp.import_rows;
  get diagnostics v_count = row_count;

  update public.product_costs c
  set cost_price = i.cost_price
  from pg_temp.import_rows i
  where c.product_id = i.id and c.shop_id = p_shop_id and i.cost_price <> 0;

  insert into public.stock_movements (shop_id, product_id, qty, type, created_by)
  select p_shop_id, id, opening_stock, 'opening', auth.uid()
  from pg_temp.import_rows
  where opening_stock > 0;

  -- Low-stock alerts (T-INV-4) for products that start at or below their
  -- minimum.
  perform public.sync_stock_alert(id)
  from pg_temp.import_rows
  where min_stock > 0;

  return v_count;
end;
$$;

revoke execute on function public.import_products(uuid, jsonb) from public, anon;
grant execute on function public.import_products(uuid, jsonb) to authenticated;
