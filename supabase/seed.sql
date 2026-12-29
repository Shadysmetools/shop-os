-- Sample data loaded after every `pnpm db:reset`.
-- LOCAL ONLY: `supabase db push` (the Deploy database workflow) never sends
-- this file, so none of it reaches staging or production.

-- Two demo shops, so you can see RLS at work (Studio → Table editor →
-- "impersonate user"): each owner sees only their own shop.
--
-- Demo logins (local test accounts, not real people):
--   ahmed@demo.shop-os.test  / demo-password-ahmed   → Ahmed Mobile
--   mona@demo.shop-os.test   / demo-password-mona    → Mona Beauty
-- Products and sales come with their own tickets (SO-M2, SO-M4).
-- Every new table with a shop_id needs seed rows for BOTH shops:
-- `pnpm test:rls` (supabase/tests/cross_tenant.test.sql) fails without them.

-- Demo users, inserted straight into Supabase Auth's table. The empty-string
-- token columns are required: Supabase Auth cannot read NULL there.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new
)
values
  (
    '00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'ahmed@demo.shop-os.test',
    extensions.crypt('demo-password-ahmed', extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{"full_name":"Ahmed (demo)"}',
    now(), now(), '', '', '', ''
  ),
  (
    '00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'mona@demo.shop-os.test',
    extensions.crypt('demo-password-mona', extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{"full_name":"Mona (demo)"}',
    now(), now(), '', '', '', ''
  );

-- Supabase Auth also needs an "email" identity per user to allow email login.
insert into auth.identities (
  id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       now(), now(), now()
from auth.users u
where u.email like '%@demo.shop-os.test';

insert into public.shops (id, name, phone, address)
values
  ('5a000000-0000-4000-8000-00000000000a', 'Ahmed Mobile', '01000000001', 'Cairo, Downtown'),
  ('5b000000-0000-4000-8000-00000000000b', 'Mona Beauty', '01000000002', 'Giza, Dokki');

insert into public.shop_members (shop_id, user_id, role)
values
  ('5a000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'owner'),
  ('5b000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000002', 'owner');

-- One pending invite per demo shop (T-ACC-6), so the cross-tenant tests have
-- rows to check. The hashes are made-up placeholders: no link opens them.
insert into public.invites (shop_id, email, role, token_hash, invited_by)
values
  ('5a000000-0000-4000-8000-00000000000a', 'karim@demo.shop-os.test', 'cashier',
   repeat('a', 64), 'a0000000-0000-4000-8000-000000000001'),
  ('5b000000-0000-4000-8000-00000000000b', 'sara@demo.shop-os.test', 'manager',
   repeat('b', 64), 'b0000000-0000-4000-8000-000000000002');

-- Products and categories for both demo shops (T-INV-1), so the cross-tenant
-- tests have rows to check. Prices are piastres: 15000 = 150.00 EGP.
insert into public.categories (id, shop_id, name)
values
  ('ca000000-0000-4000-8000-00000000000a', '5a000000-0000-4000-8000-00000000000a', 'Cases'),
  ('cb000000-0000-4000-8000-00000000000b', '5b000000-0000-4000-8000-00000000000b', 'Lipstick');

insert into public.products (
  shop_id, name_ar, name_en, sku, barcode, category_id, unit,
  sale_price, min_stock
)
values
  ('5a000000-0000-4000-8000-00000000000a', 'جراب آيفون 15 أسود', 'iPhone 15 case, black',
   'CASE-IP15-BLK', '6291041500213', 'ca000000-0000-4000-8000-00000000000a', 'piece',
   15000, 5),
  ('5a000000-0000-4000-8000-00000000000a', 'شاحن سريع 20 وات', '20W fast charger',
   'CHG-20W', null, null, 'piece', 40000, 3),
  ('5b000000-0000-4000-8000-00000000000b', 'روج أحمر', 'Red lipstick',
   'LIP-RED', '6223001234567', 'cb000000-0000-4000-8000-00000000000b', 'piece',
   12000, 4);

-- Their costs (T-INV-8): owner and manager only. The insert above already
-- made a row per product (cost 0); set the real values.
update public.product_costs c
set cost_price = v.cost_price
from (values
  ('CASE-IP15-BLK', 8000),
  ('CHG-20W', 25000),
  ('LIP-RED', 6000)
) as v (sku, cost_price)
join public.products p on p.sku = v.sku
where c.product_id = p.id;

-- Opening stock for the demo products (T-INV-3), so each shop has ledger rows.
-- Ahmed (a0...01) owns shop A, Mona (b0...02) owns shop B.
insert into public.stock_movements (shop_id, product_id, qty, type, created_by)
select p.shop_id, p.id, v.qty, 'opening', v.created_by::uuid
from (values
  -- The cases and the lipstick: one more, sold in the quick sale below.
  ('CASE-IP15-BLK', 26, 'a0000000-0000-4000-8000-000000000001'),
  ('CHG-20W', 2, 'a0000000-0000-4000-8000-000000000001'), -- min 3: low (T-INV-4)
  ('LIP-RED', 4, 'b0000000-0000-4000-8000-000000000002') -- 3 left, min 4: low (T-INV-4)
) as v (sku, qty, created_by)
join public.products p on p.sku = v.sku;
insert into public.stock_movements
  (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
select p.shop_id, p.id, -1, 'sale', 'sale', v.sale_id::uuid, v.created_by::uuid
from (values
  ('CASE-IP15-BLK', 'ca000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001'),
  ('LIP-RED', 'cb000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000002')
) as v (sku, sale_id, created_by)
join public.products p on p.sku = v.sku;

-- Low-stock alerts (T-INV-4): one low product per demo shop (20W charger,
-- red lipstick). Same rule as sync_stock_alert: on hand <= min stock > 0.
insert into public.stock_alerts (shop_id, product_id, level, min_stock)
select p.shop_id, p.id, coalesce(s.on_hand, 0), p.min_stock
from public.products p
left join (
  select shop_id, product_id, sum(qty) as on_hand
  from public.stock_movements
  group by shop_id, product_id
) s on s.shop_id = p.shop_id and s.product_id = p.id
where p.is_active and p.min_stock > 0 and coalesce(s.on_hand, 0) <= p.min_stock;

-- Contacts for both demo shops (T-CON-1). Made-up numbers.
insert into public.contacts (shop_id, type, name, phone, address, credit_limit)
values
  ('5a000000-0000-4000-8000-00000000000a', 'customer', 'الأسطى محمود',
   '+201000000011', 'Cairo, Ramses', 500000),
  ('5a000000-0000-4000-8000-00000000000a', 'both', 'Delta Parts',
   '+20220000012', null, null),
  ('5b000000-0000-4000-8000-00000000000b', 'supplier', 'Nile Cosmetics',
   '+201000000013', 'Giza, Dokki', null);

-- Their opening balances (T-CON-4): plus = they owe the shop, minus = the
-- shop owes them.
insert into public.contact_ledger (shop_id, contact_id, amount, entry_type, created_by)
select c.shop_id, c.id, v.amount, 'opening', v.created_by::uuid
from (values
  ('+201000000011', 320000, 'a0000000-0000-4000-8000-000000000001'),
  ('+20220000012', -150000, 'a0000000-0000-4000-8000-000000000001'),
  ('+201000000013', -90000, 'b0000000-0000-4000-8000-000000000002')
) as v (phone, amount, created_by)
join public.contacts c on c.phone = v.phone;

-- A note each (T-CON-5).
insert into public.contact_notes (shop_id, contact_id, body, created_by)
select c.shop_id, c.id, v.body, v.created_by::uuid
from (values
  ('+201000000011', 'بيدفع كل خميس', 'a0000000-0000-4000-8000-000000000001'),
  ('+201000000013', 'Delivers on Sundays', 'b0000000-0000-4000-8000-000000000002')
) as v (phone, body, created_by)
join public.contacts c on c.phone = v.phone;

-- A draft quotation each (T-SAL-1): two of the shop's first product. Straight
-- into the tables, because the database functions need someone logged in.
insert into public.doc_counters (shop_id, doc_type, last_number)
values
  ('5a000000-0000-4000-8000-00000000000a', 'quotation', 1),
  ('5b000000-0000-4000-8000-00000000000b', 'quotation', 1);

insert into public.sales_documents
  (shop_id, type, number, status, contact_id, contact_name, total, created_by)
select p.shop_id, 'quotation', 'Q-0001', 'draft', c.id, c.name, 2 * p.sale_price,
  v.created_by::uuid
from (values
  ('CASE-IP15-BLK', '+201000000011', 'a0000000-0000-4000-8000-000000000001'),
  ('LIP-RED', '+201000000013', 'b0000000-0000-4000-8000-000000000002')
) as v (sku, phone, created_by)
join public.products p on p.sku = v.sku
join public.contacts c on c.shop_id = p.shop_id and c.phone = v.phone;

insert into public.sales_lines
  (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
   unit_price, line_total)
select d.shop_id, d.id, 1, p.id, p.name_ar, p.name_en, p.unit, 2, p.sale_price,
  2 * p.sale_price
from public.sales_documents d
join public.products p
  on p.shop_id = d.shop_id and p.sku in ('CASE-IP15-BLK', 'LIP-RED');

-- A confirmed order each (T-SAL-2): one of the same product, held for the
-- customer. One statement: an order only takes lines while it is being made.
insert into public.doc_counters (shop_id, doc_type, last_number)
values
  ('5a000000-0000-4000-8000-00000000000a', 'order', 1),
  ('5b000000-0000-4000-8000-00000000000b', 'order', 1);

with o as (
  insert into public.sales_documents
    (shop_id, type, number, status, contact_id, contact_name, total, created_by)
  select d.shop_id, 'order', 'SO-0001', 'confirmed', d.contact_id,
    d.contact_name, l.unit_price, d.created_by
  from public.sales_documents d
  join public.sales_lines l on l.document_id = d.id
  where d.number = 'Q-0001'
  returning shop_id, id
), lines as (
  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, line_total)
  select o.shop_id, o.id, 1, l.product_id, l.name_ar, l.name_en, l.unit, 1,
    l.unit_price, l.unit_price
  from o
  join public.sales_lines l on l.shop_id = o.shop_id
  returning shop_id, document_id, product_id, qty
)
insert into public.stock_reservations (shop_id, order_id, product_id, qty)
select shop_id, document_id, product_id, qty from lines;

-- An order each that waits for the owner (T-SAL-5): 25% off one of the same
-- product. Nobody's name is on them: an owner's own discount never waits, and
-- the demo shops have no cashier yet.
update public.doc_counters set last_number = 2
where doc_type in ('quotation', 'order');

with docs as (
  insert into public.sales_documents
    (id, shop_id, type, number, status, contact_id, contact_name, source_id,
     total, created_by)
  select
    v.id::uuid, d.shop_id, v.type, v.number, v.status, d.contact_id,
    d.contact_name, v.source_id::uuid, round(l.unit_price * 0.75), null
  from (values
    ('Ahmed Mobile', 'da000000-0000-4000-8000-00000000000a', 'quotation', 'Q-0002', 'converted', null),
    ('Ahmed Mobile', 'ea000000-0000-4000-8000-00000000000a', 'order', 'SO-0002', 'pending', 'da000000-0000-4000-8000-00000000000a'),
    ('Mona Beauty', 'db000000-0000-4000-8000-00000000000b', 'quotation', 'Q-0002', 'converted', null),
    ('Mona Beauty', 'eb000000-0000-4000-8000-00000000000b', 'order', 'SO-0002', 'pending', 'db000000-0000-4000-8000-00000000000b')
  ) as v (shop, id, type, number, status, source_id)
  join public.shops s on s.name = v.shop
  join public.sales_documents d on d.shop_id = s.id and d.number = 'Q-0001'
  join public.sales_lines l on l.document_id = d.id
  returning id, shop_id, type
), lines as (
  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, discount_pct, line_total)
  select n.shop_id, n.id, 1, l.product_id, l.name_ar, l.name_en, l.unit, 1,
    l.unit_price, 25, round(l.unit_price * 0.75)
  from docs n
  join public.sales_documents d on d.shop_id = n.shop_id and d.number = 'Q-0001'
  join public.sales_lines l on l.document_id = d.id
)
insert into public.approvals
  (shop_id, document_id, discount_pct, status)
select shop_id, id, 25, 'pending' from docs where type = 'order';

-- A quick sale each, paid in cash (T-SAL-4): one of the same product to a
-- walk-in customer. Its stock movement is above.
insert into public.doc_counters (shop_id, doc_type, last_number)
values
  ('5a000000-0000-4000-8000-00000000000a', 'invoice', 1),
  ('5b000000-0000-4000-8000-00000000000b', 'invoice', 1);

with sold as (
  insert into public.sales_documents
    (id, shop_id, type, number, status, total, created_by)
  select v.id::uuid, p.shop_id, 'invoice', 'INV-0001', 'posted', p.sale_price,
    v.created_by::uuid
  from (values
    ('CASE-IP15-BLK', 'ca000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001'),
    ('LIP-RED', 'cb000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000002')
  ) as v (sku, id, created_by)
  join public.products p on p.sku = v.sku
  returning shop_id, id, total, created_by
), lines as (
  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, line_total, unit_cost)
  select s.shop_id, s.id, 1, p.id, p.name_ar, p.name_en, p.unit, 1,
    p.sale_price, p.sale_price, c.cost_price
  from sold s
  join public.products p
    on p.shop_id = s.shop_id and p.sku in ('CASE-IP15-BLK', 'LIP-RED')
  join public.product_costs c on c.product_id = p.id
)
insert into public.payments
  (shop_id, document_id, direction, method, amount, created_by)
select shop_id, id, 'in', 'cash', total, created_by from sold;

-- Another quick sale each, and its return (T-SAL-6): the item came back and so
-- did the cash, so the stock is as it was.
update public.doc_counters set last_number = 2 where doc_type = 'invoice';

with sold as (
  insert into public.sales_documents
    (id, shop_id, type, number, status, total, created_by)
  select v.id::uuid, d.shop_id, 'invoice', 'INV-0002', 'posted', d.total,
    d.created_by
  from (values
    ('ca000000-0000-4000-8000-00000000000a', 'cc000000-0000-4000-8000-00000000000a'),
    ('cb000000-0000-4000-8000-00000000000b', 'cd000000-0000-4000-8000-00000000000b')
  ) as v (first_id, id)
  join public.sales_documents d on d.id = v.first_id::uuid
  returning shop_id, id, total, created_by
), lines as (
  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, line_total, unit_cost)
  select s.shop_id, s.id, 1, l.product_id, l.name_ar, l.name_en, l.unit, 1,
    l.unit_price, l.line_total, l.unit_cost
  from sold s
  join public.sales_documents d
    on d.shop_id = s.shop_id and d.number = 'INV-0001'
  join public.sales_lines l on l.document_id = d.id
  returning shop_id, document_id, product_id
), returns as (
  insert into public.sales_returns
    (shop_id, document_id, reason, amount, refund, refund_method, created_by)
  select shop_id, id, 'faulty', total, total, 'cash', created_by from sold
  returning shop_id, id, document_id
), return_lines as (
  insert into public.sales_return_lines
    (shop_id, return_id, document_id, product_id, qty)
  select r.shop_id, r.id, r.document_id, l.product_id, 1
  from returns r join lines l on l.document_id = r.document_id
), paid as (
  insert into public.payments
    (shop_id, document_id, direction, method, amount, created_by)
  select s.shop_id, s.id, v.direction, 'cash', s.total, s.created_by
  from sold s cross join (values (1, 'in'), (2, 'out')) as v (n, direction)
  order by v.n
)
insert into public.stock_movements
  (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
select l.shop_id, l.product_id, v.qty, v.type, 'sale', s.id, s.created_by
from sold s
join lines l on l.document_id = s.id
cross join (values (-1, 'sale'), (1, 'returned')) as v (qty, type)
order by v.qty;

-- A draft purchase order each (T-PUR-1): 10 of the same product from the
-- shop's supplier, at its cost. One statement: lines are added while the
-- order is a draft.
insert into public.doc_counters (shop_id, doc_type, last_number)
values
  ('5a000000-0000-4000-8000-00000000000a', 'purchase_order', 1),
  ('5b000000-0000-4000-8000-00000000000b', 'purchase_order', 1);

with po as (
  insert into public.purchase_orders
    (shop_id, number, supplier_id, total, created_by)
  select c.shop_id, 'PO-0001', c.id, 10 * pc.cost_price, v.created_by::uuid
  from (values
    ('+20220000012', 'CASE-IP15-BLK', 'a0000000-0000-4000-8000-000000000001'),
    ('+201000000013', 'LIP-RED', 'b0000000-0000-4000-8000-000000000002')
  ) as v (phone, sku, created_by)
  join public.contacts c on c.phone = v.phone
  join public.products p on p.shop_id = c.shop_id and p.sku = v.sku
  join public.product_costs pc on pc.product_id = p.id
  returning shop_id, id, total
)
insert into public.purchase_lines
  (shop_id, po_id, position, product_id, name_ar, name_en, unit, qty_ordered,
   unit_cost, line_total)
select po.shop_id, po.id, 1, p.id, p.name_ar, p.name_en, p.unit, 10,
  pc.cost_price, po.total
from po
join public.products p
  on p.shop_id = po.shop_id and p.sku in ('CASE-IP15-BLK', 'LIP-RED')
join public.product_costs pc on pc.product_id = p.id;

-- T-PUR-2: that order went to the supplier and 1 of the 10 arrived: a goods
-- receipt, its line and the "purchase" stock movement. Partly received. Only
-- 1, so the red lipstick (3 on hand, min 4) is still low, like its alert.
update public.purchase_orders set status = 'sent' where number = 'PO-0001';

insert into public.goods_receipts (id, shop_id, po_id, created_by)
select v.id::uuid, o.shop_id, o.id, o.created_by
from (values
  ('5a000000-0000-4000-8000-0000000000c1', '5a000000-0000-4000-8000-00000000000a'),
  ('5b000000-0000-4000-8000-0000000000c1', '5b000000-0000-4000-8000-00000000000b')
) as v (id, shop_id)
join public.purchase_orders o
  on o.shop_id = v.shop_id::uuid and o.number = 'PO-0001';

insert into public.goods_receipt_lines
  (shop_id, receipt_id, po_line_id, product_id, qty, unit_cost)
select r.shop_id, r.id, l.id, l.product_id, 1, l.unit_cost
from public.goods_receipts r
join public.purchase_lines l on l.po_id = r.po_id;

update public.purchase_lines set qty_received = 1
where po_id in (select po_id from public.goods_receipts);

insert into public.stock_movements
  (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
select r.shop_id, l.product_id, l.qty, 'purchase', 'purchase', r.id,
  r.created_by
from public.goods_receipts r
join public.goods_receipt_lines l on l.receipt_id = r.id;

update public.purchase_orders set status = 'partially_received'
where number = 'PO-0001';

-- T-PUR-3: a cost history for each shop. The starting costs above are not
-- changes; these are, made by hand (the charger went up to 260.00, the
-- lipstick to 62.00).
update public.product_costs c
set cost_price = v.cost_price
from (values ('CHG-20W', 26000), ('LIP-RED', 6200)) as v (sku, cost_price)
join public.products p on p.sku = v.sku
where c.product_id = p.id;

-- T-AI-2: an old Telegram link for each owner, already ended (so the demo
-- shops show "not linked"), and the used code it came from. The hash is
-- made up: no digits give it.
insert into public.telegram_link_codes (id, shop_id, user_id, code_hash, expires_at, used_at) values
  ('7c000000-0000-4000-8000-00000000000a', '5a000000-0000-4000-8000-00000000000a',
   'a0000000-0000-4000-8000-000000000001', repeat('c', 64), now() - interval '30 days', now() - interval '30 days'),
  ('7c000000-0000-4000-8000-00000000000b', '5b000000-0000-4000-8000-00000000000b',
   'b0000000-0000-4000-8000-000000000002', repeat('d', 64), now() - interval '30 days', now() - interval '30 days');
insert into public.telegram_links (shop_id, user_id, telegram_user_id, chat_id, telegram_username, code_id, linked_at, revoked_at) values
  ('5a000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001',
   900000001, 900000001, 'ahmed_demo', '7c000000-0000-4000-8000-00000000000a', now() - interval '30 days', now() - interval '20 days'),
  ('5b000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000002',
   900000002, 900000002, 'mona_demo', '7c000000-0000-4000-8000-00000000000b', now() - interval '30 days', now() - interval '20 days');
