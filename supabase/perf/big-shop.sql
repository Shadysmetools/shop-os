-- T-REP-5: a big fake shop for speed tests. LOCAL ONLY: `pnpm perf:seed`
-- (psql inside the local database container). Never run it on
-- staging or production.
--
-- "Perf Shop": an owner, 2 cashiers, 300 products, 2,000 customers and
-- 50,000 posted invoices over the last 365 days (about 137 a day, today
-- too), 1 to 4 lines each, paid in cash, or on a customer's account with a
-- payment later; 1 in 50 has a return. Plus 5,000 orders and quotations,
-- which reports must skip. Running it again rebuilds the shop.
--
-- 100 products are low (min stock over on hand), with open alerts: the
-- menu badge counts them on every page.
--
-- Plus 300 small "Neighbour" shops (3 products, 10 invoices, a return
-- each): production has many shops, and Postgres plans a function's query
-- for "one shop" as table rows / number of shops. With only the Perf Shop
-- and the 2 demo shops, a third of every table would look like one shop.
--
-- Log in (local only): perf-owner@perf.shop-os.test / perf-password-1
--
-- The old shops are deleted first; then one `do` block builds the new ones,
-- all or nothing (if it fails, run it again). The SET around it pauses the
-- triggers.
-- Triggers are paused (session_replication_role = replica) so 50k invoices
-- take seconds: this file fills in what they would have (costs, names,
-- ledger lines). It deletes only its own shops (by id).

-- 0. Start again: the old Perf Shop and its neighbours (ids 5e1…), with
--    triggers ON, so deleting a shop takes everything in it (cascade).
delete from public.shops
where id = '5e000000-0000-4000-8000-00000000000e' or id::text like '5e100000-%';
delete from auth.users where email like '%@perf.shop-os.test';

set session_replication_role = replica;

do $seed$
declare
  v_shop constant uuid := '5e000000-0000-4000-8000-00000000000e';
  t text;
begin
drop table if exists perf_products, perf_customers, perf_docs, perf_lines,
  perf_returns, nb_shops, nb_products, nb_docs, nb_returns;
perform setseed(0.42);

-- 1. The people.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated',
  'authenticated', u.email,
  extensions.crypt('perf-password-1', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}',
  jsonb_build_object('full_name', u.name), now(), now(), '', '', '', ''
from (values
  ('e0000000-0000-4000-8000-000000000001'::uuid, 'perf-owner@perf.shop-os.test', 'Omar Perf'),
  ('e0000000-0000-4000-8000-000000000002'::uuid, 'perf-cashier1@perf.shop-os.test', 'Salma Perf'),
  ('e0000000-0000-4000-8000-000000000003'::uuid, 'perf-cashier2@perf.shop-os.test', 'Youssef Perf')
) as u (id, email, name);

insert into auth.identities (
  id, user_id, provider_id, provider, identity_data, last_sign_in_at,
  created_at, updated_at
)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       now(), now(), now()
from auth.users u
where u.email like '%@perf.shop-os.test';

insert into public.shops (id, name, phone, address)
values ('5e000000-0000-4000-8000-00000000000e', 'Perf Shop', '01000000099', 'Cairo');

insert into public.shop_members (shop_id, user_id, role)
values
  ('5e000000-0000-4000-8000-00000000000e', 'e0000000-0000-4000-8000-000000000001', 'owner'),
  ('5e000000-0000-4000-8000-00000000000e', 'e0000000-0000-4000-8000-000000000002', 'cashier'),
  ('5e000000-0000-4000-8000-00000000000e', 'e0000000-0000-4000-8000-000000000003', 'cashier');

-- 2. 300 products (price 5 to 500 EGP, cost 60%) and 2,000 customers.
create temp table perf_products as
select
  gen_random_uuid() as id, n,
  (500 + floor(random() * 49500))::bigint as price
from generate_series(1, 300) n;

insert into public.products (id, shop_id, name_ar, name_en, sku, unit, sale_price, min_stock)
select id, '5e000000-0000-4000-8000-00000000000e', 'منتج ' || n, 'Product ' || n,
       'PERF-' || n, 'piece', price, 5
from perf_products;

insert into public.product_costs (product_id, shop_id, cost_price)
select id, '5e000000-0000-4000-8000-00000000000e', round(price * 0.6)
from perf_products;

-- 20 categories, 15 products each.
insert into public.categories (id, shop_id, name)
select ('5e000000-0000-4000-8000-0000000c' || lpad(k::text, 4, '0'))::uuid,
       '5e000000-0000-4000-8000-00000000000e', 'Category ' || k
from generate_series(1, 20) k;
update public.products p
set category_id = ('5e000000-0000-4000-8000-0000000c' || lpad((1 + x.n % 20)::text, 4, '0'))::uuid
from perf_products x
where p.id = x.id;

-- 100 low products: min stock above anything they could have, and the open
-- alert the LowStockObserver would have made.
update public.products p set min_stock = 1000000
from perf_products x where p.id = x.id and x.n <= 100;
insert into public.stock_alerts (shop_id, product_id, level, min_stock, created_at)
select '5e000000-0000-4000-8000-00000000000e', id, 0, 1000000, now() - interval '30 days'
from perf_products where n <= 100;

insert into public.stock_movements (shop_id, product_id, qty, type, created_at, created_by_name)
select '5e000000-0000-4000-8000-00000000000e', id, 100000, 'opening',
       now() - interval '366 days', 'Omar'
from perf_products;

create temp table perf_customers as
select gen_random_uuid() as id, n from generate_series(1, 2000) n;

insert into public.contacts (id, shop_id, type, name, phone)
select id, '5e000000-0000-4000-8000-00000000000e', 'customer',
       'Customer ' || n, '+2010' || lpad(n::text, 8, '0')
from perf_customers;

-- 3. 55,000 documents: 50,000 posted invoices, 5,000 orders and quotations.
create temp table perf_docs as
select
  gen_random_uuid() as id, n,
  case when n <= 50000 then 'invoice'
       when n % 2 = 0 then 'order' else 'quotation' end as type,
  now() - random() * interval '365 days' as created_at,
  (array['e0000000-0000-4000-8000-000000000001',
         'e0000000-0000-4000-8000-000000000002',
         'e0000000-0000-4000-8000-000000000003'])[1 + floor(random() * 3)]::uuid
    as seller,
  case when random() < 0.3 then 1 + floor(random() * 2000)::int end
    as customer_n,
  1 + floor(random() * 4)::int as line_count,
  floor(random() * 300)::int as first_product
from generate_series(1, 55000) gs(n);
alter table perf_docs add column customer uuid;
update perf_docs d set customer = c.id from perf_customers c where c.n = d.customer_n;
-- (today has invoices too: the dashboard's first card)
update perf_docs set created_at = now() - random() * interval '10 hours'
where n % 365 = 0 and type = 'invoice';

create temp table perf_lines as
select
  d.id as document_id, d.created_at, pick.pos,
  p.id as product_id, p.n as product_n, p.price,
  (1 + floor(random() * 3))::int as qty
from perf_docs d
cross join lateral (
  -- different products on one invoice: steps of 37 from a random one
  select pos, 1 + (d.first_product + pos * 37) % 300 as product_n
  from generate_series(1, d.line_count) pos
) pick
join perf_products p on p.n = pick.product_n;

insert into public.sales_lines (
  shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
  unit_price, line_total, unit_cost
)
select '5e000000-0000-4000-8000-00000000000e', document_id, pos, product_id,
       'منتج ' || product_n, 'Product ' || product_n, 'piece', qty, price,
       price * qty, round(price * 0.6)
from perf_lines;

insert into public.sales_documents (
  id, shop_id, type, number, status, contact_id, contact_name, total,
  created_by, created_by_name, created_at
)
select d.id, '5e000000-0000-4000-8000-00000000000e', d.type,
       upper(left(d.type, 3)) || '-' || lpad(d.n::text, 6, '0'),
       case d.type when 'invoice' then 'posted'
                   when 'order' then 'confirmed' else 'draft' end,
       d.customer, case when d.customer is not null then 'Customer' end,
       t.total,
       d.seller,
       case d.seller when 'e0000000-0000-4000-8000-000000000001' then 'Omar Perf'
                     when 'e0000000-0000-4000-8000-000000000002' then 'Salma Perf'
                     else 'Youssef Perf' end,
       d.created_at
from perf_docs d
join (
  select document_id, sum(price * qty) as total from perf_lines group by document_id
) t on t.document_id = d.id;

-- 4. Money: walk-ins pay cash at once; a customer's invoice goes on their
--    account (+total) and they pay it a few days later (-total).
insert into public.payments (
  shop_id, document_id, contact_id, direction, method, amount, received,
  created_by, created_at
)
select '5e000000-0000-4000-8000-00000000000e', s.id, s.contact_id, 'in',
       case when s.contact_id is null then 'cash' else 'card' end,
       s.total, null, s.created_by,
       -- never in the future
       least(now(), s.created_at + case when s.contact_id is null then interval '0'
                                        else interval '5 days' end)
from public.sales_documents s
join perf_docs d on d.id = s.id
where d.type = 'invoice'
  -- 1 in 10 customers hasn't paid yet: someone owes the shop.
  and (s.contact_id is null or d.n % 10 <> 0);

insert into public.contact_ledger (
  shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by, created_at
)
select shop_id, contact_id, total, 'invoice', 'invoice', id, created_by, created_at
from public.sales_documents
where shop_id = '5e000000-0000-4000-8000-00000000000e'
  and type = 'invoice' and contact_id is not null;

insert into public.contact_ledger (
  shop_id, contact_id, amount, entry_type, ref_type, ref_id, created_by, created_at
)
select shop_id, contact_id, -amount, 'payment', 'payment', id, created_by, created_at
from public.payments
where shop_id = '5e000000-0000-4000-8000-00000000000e' and contact_id is not null;

-- 5. Stock out for every invoice line.
insert into public.stock_movements (
  shop_id, product_id, qty, type, ref_type, ref_id, created_at, created_by_name
)
select '5e000000-0000-4000-8000-00000000000e', l.product_id, -l.qty, 'sale',
       'sale', l.document_id, l.created_at, 'Omar'
from perf_lines l
join perf_docs d on d.id = l.document_id
where d.type = 'invoice';

-- 6. 1 in 50 invoices: its first line comes back a day later, as a refund.
create temp table perf_returns as
select gen_random_uuid() as id, l.document_id, l.product_id, l.qty,
       l.price * l.qty as amount,
       least(now(), l.created_at + interval '1 day') as created_at
from perf_lines l
join perf_docs d on d.id = l.document_id
where d.type = 'invoice' and d.n % 50 = 0 and l.pos = 1;

insert into public.sales_returns (
  id, shop_id, document_id, reason, amount, refund, refund_method, created_at
)
select id, '5e000000-0000-4000-8000-00000000000e', document_id, 'changed_mind',
       amount, amount, 'cash', created_at
from perf_returns;

insert into public.sales_return_lines (shop_id, return_id, document_id, product_id, qty)
select '5e000000-0000-4000-8000-00000000000e', id, document_id, product_id, qty
from perf_returns;

insert into public.stock_movements (shop_id, product_id, qty, type, created_at, created_by_name)
select '5e000000-0000-4000-8000-00000000000e', product_id, qty, 'returned',
       created_at, 'Omar'
from perf_returns;

-- 7. 300 small neighbour shops (see the top).
create temp table nb_shops as
select ('5e100000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid as id, n
from generate_series(1, 300) n;
insert into public.shops (id, name) select id, 'Neighbour ' || n from nb_shops;

create temp table nb_products as
select gen_random_uuid() as id, s.id as shop_id, k, 1000 * k as price
from nb_shops s cross join generate_series(1, 3) k;
insert into public.products (id, shop_id, name_en, unit, sale_price)
select id, shop_id, 'Item ' || k, 'piece', price from nb_products;
insert into public.product_costs (product_id, shop_id, cost_price)
select id, shop_id, price / 2 from nb_products;
insert into public.stock_movements (shop_id, product_id, qty, type, created_at)
select shop_id, id, 100, 'opening', now() - interval '366 days' from nb_products;

insert into public.contacts (shop_id, type, name, phone)
select id, 'customer', 'Buyer ' || n, '+2011' || lpad(n::text, 8, '0') from nb_shops;

create temp table nb_docs as
select gen_random_uuid() as id, p.shop_id, p.id as product_id, p.price,
       now() - random() * interval '365 days' as created_at
from nb_products p cross join generate_series(1, 4) i
where i <= case p.k when 3 then 2 else 4 end; -- 4 + 4 + 2 = 10 a shop
insert into public.sales_documents (id, shop_id, type, number, status, total, created_at)
select id, shop_id, 'invoice', 'INV-' || row_number() over (partition by shop_id),
       'posted', price, created_at
from nb_docs;
insert into public.sales_lines (
  shop_id, document_id, position, product_id, unit, qty, unit_price, line_total, unit_cost
)
select shop_id, id, 1, product_id, 'piece', 1, price, price, price / 2 from nb_docs;
insert into public.payments (shop_id, document_id, direction, method, amount, created_at)
select shop_id, id, 'in', 'cash', price, created_at from nb_docs;
insert into public.stock_movements (shop_id, product_id, qty, type, ref_type, ref_id, created_at)
select shop_id, product_id, -1, 'sale', 'sale', id, created_at from nb_docs;

create temp table nb_returns as
select distinct on (shop_id) gen_random_uuid() as rid, * from nb_docs order by shop_id, created_at;
insert into public.sales_returns (id, shop_id, document_id, reason, amount, refund, refund_method, created_at)
select rid, shop_id, id, 'changed_mind', price, price, 'cash',
       least(now(), created_at + interval '1 day')
from nb_returns;
insert into public.sales_return_lines (shop_id, return_id, document_id, product_id, qty)
select shop_id, rid, id, product_id, 1 from nb_returns;

analyze public.sales_documents, public.sales_lines, public.payments,
  public.sales_returns, public.sales_return_lines, public.contact_ledger,
  public.stock_movements, public.products, public.contacts,
  public.product_costs, public.shops;

raise notice 'Perf Shop: % invoices, % lines, % returns',
  (select count(*) from public.sales_documents
   where shop_id = '5e000000-0000-4000-8000-00000000000e' and type = 'invoice'),
  (select count(*) from public.sales_lines
   where shop_id = '5e000000-0000-4000-8000-00000000000e'),
  (select count(*) from public.sales_returns
   where shop_id = '5e000000-0000-4000-8000-00000000000e');
end;
$seed$;

set session_replication_role = origin;
