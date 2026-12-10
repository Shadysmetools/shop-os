-- T-INV-7: a barcode scan looks up products by (shop_id, barcode). This
-- index keeps that one quick lookup however many products a shop has
-- (EXPLAIN on 2,000 products: "Index Scan using
-- products_shop_id_barcode_key"). It comes from the unique constraint in
-- create_products; this test fails if a migration ever drops it.
-- Run with `pnpm test:rls` (supabase test db). Rolled back: leaves no trace.

begin;
create extension if not exists pgtap with schema extensions;

select plan(2);

select has_index(
  'public', 'products', 'products_shop_id_barcode_key',
  array['shop_id', 'barcode'],
  'products has the (shop_id, barcode) index for barcode scans'
);

-- What the planner really does with a shop of 2,000 products (rolled
-- back at the end): the lookup must use that index, not scan the shop.
insert into public.products (shop_id, name_en, barcode, sale_price)
select s.id, 'Load ' || n, (6220000000000 + n)::text, 100
from public.shops s, generate_series(1, 2000) n
where s.name = 'Ahmed Mobile';
analyze public.products;
create function pg_temp.plan_of(query text) returns text
language plpgsql as $fn$
declare
  line record;
  plan text := '';
begin
  for line in execute 'explain ' || query loop
    plan := plan || line."QUERY PLAN" || E'\n';
  end loop;
  return plan;
end;
$fn$;
select matches(
  pg_temp.plan_of($$
    select id from public.products
    where shop_id = (select id from public.shops where name = 'Ahmed Mobile')
      and barcode = '6220000001234'
  $$),
  'products_shop_id_barcode_key',
  'the barcode lookup uses products_shop_id_barcode_key'
);

select * from finish();
rollback;
