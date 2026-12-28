-- T-REP-1: the report functions against numbers worked out by hand.
--
-- One shop with sales at fixed times. Rows are written straight into the
-- tables (session_replication_role = replica skips the triggers that stop
-- old dates and direct writes), so every time is exact. Then Ahmed (the
-- demo owner of supabase/seed.sql) calls the functions the way the API does.
-- Run with `pnpm test:rls`. Rolled back: leaves no trace.
--
-- Day D = 10 November 2026 in Cairo (UTC+2).
--   INV-1  09:00  Phone 1 × 100.00, cost 60.00              total 100.00
--   INV-2  13:00  Case  2 × 125.00, 20% off the line         total 200.00
--                 (= 200.00), cost 2 × 60.00
--   INV-3  23:30  Phone 2 × 100.00 + Case 1 × 175.00 = 375,  total 300.00
--                 20% off the whole sale; cost 2 × 50 + 50
--   Return 18:00  1 Phone of INV-1: 100.00 back, its cost 60.00 back
--   Not sales: a cancelled invoice, an order, a quotation (999.00 each)
-- D:     sales 600 - 100 = 500, cost 330 - 60 = 270, profit 230, 3 invoices
-- D + 1: INV-4 at 00:30 Cairo (still 10 Nov in UTC!): Phone 1 × 100, cost 60
--
-- INV-3's 300.00 is shared over its lines by their worth: Phone 200/375 of it
-- = 160.00, Case the rest = 140.00.
--   Phones: 100 + 160 - 100 = 160, cost 60 + 100 - 60 = 100, profit 60
--   Cases:  200 + 140       = 340, cost 120 + 50     = 170, profit 170

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- The shop, written as the database owner with the triggers off.
-- ---------------------------------------------------------------------------
set local session_replication_role = replica;

insert into public.shops (id, name) values
  ('7e000000-0000-4000-8000-000000000001', 'Report shop');
insert into public.shop_members (shop_id, user_id, role) values
  ('7e000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-000000000001', 'owner');
insert into public.categories (id, shop_id, name) values
  ('7e000000-0000-4000-8000-0000000000c1',
   '7e000000-0000-4000-8000-000000000001', 'Phones'),
  ('7e000000-0000-4000-8000-0000000000c2',
   '7e000000-0000-4000-8000-000000000001', 'Cases');
insert into public.products (id, shop_id, name_en, unit, sale_price, category_id)
values
  ('7e000000-0000-4000-8000-0000000000a1',
   '7e000000-0000-4000-8000-000000000001', 'Phone', 'piece', 10000,
   '7e000000-0000-4000-8000-0000000000c1'),
  ('7e000000-0000-4000-8000-0000000000a2',
   '7e000000-0000-4000-8000-000000000001', 'Case', 'piece', 12500,
   '7e000000-0000-4000-8000-0000000000c2');

create function pg_temp.doc(
  p_n int, p_type text, p_status text, p_total bigint, p_pct numeric,
  p_at timestamptz
) returns void language sql as $$
  insert into public.sales_documents (
    id, shop_id, type, number, status, total, discount_pct,
    created_by, created_by_name, created_at
  ) values (
    ('7e000000-0000-4000-8000-0000000001' || lpad(p_n::text, 2, '0'))::uuid,
    '7e000000-0000-4000-8000-000000000001', p_type, 'R-' || p_n, p_status,
    p_total, p_pct, 'a0000000-0000-4000-8000-000000000001', 'Ahmed Samy', p_at
  );
$$;
create function pg_temp.line(
  p_n int, p_pos int, p_product text, p_qty numeric, p_price bigint,
  p_pct numeric, p_cost bigint
) returns void language sql as $$
  insert into public.sales_lines (
    shop_id, document_id, position, product_id, name_en, unit, qty,
    unit_price, discount_pct, line_total, unit_cost
  ) values (
    '7e000000-0000-4000-8000-000000000001',
    ('7e000000-0000-4000-8000-0000000001' || lpad(p_n::text, 2, '0'))::uuid,
    p_pos, ('7e000000-0000-4000-8000-0000000000' || p_product)::uuid, 'x',
    'piece', p_qty, p_price, p_pct,
    round(p_qty * p_price * (100 - p_pct) * 0.01), p_cost
  );
$$;

select pg_temp.doc(1, 'invoice', 'posted', 10000, 0, '2026-11-10 09:00 Africa/Cairo');
select pg_temp.line(1, 1, 'a1', 1, 10000, 0, 6000);
select pg_temp.doc(2, 'invoice', 'posted', 20000, 0, '2026-11-10 13:00 Africa/Cairo');
select pg_temp.line(2, 1, 'a2', 2, 12500, 20, 6000);
select pg_temp.doc(3, 'invoice', 'posted', 30000, 20, '2026-11-10 23:30 Africa/Cairo');
select pg_temp.line(3, 1, 'a1', 2, 10000, 0, 5000);
select pg_temp.line(3, 2, 'a2', 1, 17500, 0, 5000);
select pg_temp.doc(4, 'invoice', 'posted', 10000, 0, '2026-11-11 00:30 Africa/Cairo');
select pg_temp.line(4, 1, 'a1', 1, 10000, 0, 6000);
-- Never sales.
select pg_temp.doc(5, 'invoice', 'cancelled', 99900, 0, '2026-11-10 10:00 Africa/Cairo');
select pg_temp.line(5, 1, 'a1', 9.99, 10000, 0, 6000);
select pg_temp.doc(6, 'order', 'confirmed', 99900, 0, '2026-11-10 10:00 Africa/Cairo');
select pg_temp.line(6, 1, 'a1', 9.99, 10000, 0, null);
select pg_temp.doc(7, 'quotation', 'draft', 99900, 0, '2026-11-10 10:00 Africa/Cairo');
select pg_temp.line(7, 1, 'a1', 9.99, 10000, 0, null);

insert into public.sales_returns (
  id, shop_id, document_id, reason, amount, refund, refund_method, created_at
) values (
  '7e000000-0000-4000-8000-000000000201', '7e000000-0000-4000-8000-000000000001',
  '7e000000-0000-4000-8000-000000000101', 'faulty', 10000, 10000, 'cash',
  '2026-11-10 18:00 Africa/Cairo'
);
insert into public.sales_return_lines (shop_id, return_id, document_id, product_id, qty)
values (
  '7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-000000000201',
  '7e000000-0000-4000-8000-000000000101', '7e000000-0000-4000-8000-0000000000a1', 1
);

-- Who owes us. Mahmoud: 500 opening (Oct 1), 300 invoice (Nov 1), paid 600
-- (Nov 5) -> owes 200, covered by the newest debt: unpaid since Nov 1.
-- Nadia: 1,000 since Sep 1. Zero: paid it all. Nile: we owe them.
insert into public.contacts (id, shop_id, name, phone, type, is_active) values
  ('7e000000-0000-4000-8000-0000000003a1', '7e000000-0000-4000-8000-000000000001',
   'Mahmoud', '+201000000901', 'customer', true),
  ('7e000000-0000-4000-8000-0000000003a2', '7e000000-0000-4000-8000-000000000001',
   'Nadia', '+201000000902', 'customer', true),
  ('7e000000-0000-4000-8000-0000000003a3', '7e000000-0000-4000-8000-000000000001',
   'Zero', '+201000000903', 'customer', true),
  ('7e000000-0000-4000-8000-0000000003a4', '7e000000-0000-4000-8000-000000000001',
   'Nile', '+201000000904', 'supplier', true),
  ('7e000000-0000-4000-8000-0000000003a5', '7e000000-0000-4000-8000-000000000001',
   'Archived', '+201000000905', 'customer', false);
insert into public.contact_ledger (shop_id, contact_id, amount, entry_type, created_at)
values
  ('7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000003a1',
   50000, 'opening', '2026-10-01 12:00 Africa/Cairo'),
  ('7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000003a1',
   30000, 'invoice', '2026-11-01 12:00 Africa/Cairo'),
  ('7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000003a1',
   -60000, 'payment', '2026-11-05 12:00 Africa/Cairo'),
  ('7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000003a2',
   100000, 'invoice', '2026-09-01 12:00 Africa/Cairo'),
  ('7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000003a3',
   40000, 'invoice', '2026-08-01 12:00 Africa/Cairo'),
  ('7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000003a3',
   -40000, 'payment', '2026-08-02 12:00 Africa/Cairo'),
  ('7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000003a4',
   -70000, 'bill', '2026-07-01 12:00 Africa/Cairo'),
  ('7e000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000003a5',
   20000, 'invoice', '2026-06-01 12:00 Africa/Cairo');

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Logged in as Ahmed.
-- ---------------------------------------------------------------------------
create function pg_temp.as_ahmed() returns void language sql as $$
  select set_config('role', 'authenticated', true);
  select set_config(
    'request.jwt.claims',
    '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated"}',
    true
  );
$$;
select pg_temp.as_ahmed();

-- The day: returns, discounts, and only posted invoices.
select results_eq(
  $$ select key, sales, cost, profit, margin_pct, invoices
     from public.report_sales_summary(
       '7e000000-0000-4000-8000-000000000001', '2026-11-10', '2026-11-10') $$,
  $$ values ('total', 50000::bigint, 27000::bigint, 23000::bigint, 46.00::numeric, 3::bigint) $$,
  'day D: sales 500.00, cost 270.00, profit 230.00, 46% margin, 3 invoices'
);

-- Cairo days, not UTC days: 23:30 stays on D, 00:30 is D + 1.
select results_eq(
  $$ select key, sales, invoices
     from public.report_sales_summary(
       '7e000000-0000-4000-8000-000000000001', '2026-11-09', '2026-11-12', 'day') $$,
  $$ values ('2026-11-10', 50000::bigint, 3::bigint),
            ('2026-11-11', 10000::bigint, 1::bigint) $$,
  'by day in Cairo time: the 23:30 sale on the 10th, the 00:30 sale on the 11th'
);

select results_eq(
  $$ select label, sales, cost, profit, invoices
     from public.report_sales_summary(
       '7e000000-0000-4000-8000-000000000001', '2026-11-10', '2026-11-10', 'category') $$,
  $$ values ('Cases', 34000::bigint, 17000::bigint, 17000::bigint, 2::bigint),
            ('Phones', 16000::bigint, 10000::bigint, 6000::bigint, 2::bigint) $$,
  'by category, the whole-sale discount shared over the lines; the rows add up to the day'
);

select results_eq(
  $$ select label, sales, profit
     from public.report_sales_summary(
       '7e000000-0000-4000-8000-000000000001', '2026-11-10', '2026-11-10', 'product') $$,
  $$ values ('Case', 34000::bigint, 17000::bigint),
            ('Phone', 16000::bigint, 6000::bigint) $$,
  'by product'
);

select results_eq(
  $$ select label, sales, invoices
     from public.report_sales_summary(
       '7e000000-0000-4000-8000-000000000001', '2026-11-10', '2026-11-11', 'seller') $$,
  $$ values ('Ahmed Samy', 60000::bigint, 4::bigint) $$,
  'by seller'
);

select results_eq(
  $$ select key, sales, cost, profit, margin_pct, invoices
     from public.report_sales_summary(
       '7e000000-0000-4000-8000-000000000001', '2026-11-01', '2026-11-05') $$,
  $$ values ('total', 0::bigint, 0::bigint, 0::bigint, null::numeric, 0::bigint) $$,
  'no sales: one row of zeros, no margin'
);

select throws_ok(
  $$ select * from public.report_sales_summary(
       '7e000000-0000-4000-8000-000000000001', '2026-11-10', '2026-11-10', 'week') $$,
  'P0001', 'report_group_invalid', 'an unknown grouping is refused'
);
select throws_ok(
  $$ select * from public.report_sales_summary(
       '7e000000-0000-4000-8000-000000000001', '2026-11-10', '2026-11-09') $$,
  'P0001', 'report_range_invalid', 'a range that ends before it starts is refused'
);

select results_eq(
  $$ select name_en, qty, sales, profit
     from public.report_top_products(
       '7e000000-0000-4000-8000-000000000001', '2026-11-10', '2026-11-10') $$,
  $$ values ('Case', 3.000::numeric, 34000::bigint, 17000::bigint),
            ('Phone', 2.000::numeric, 16000::bigint, 6000::bigint) $$,
  'top products by quantity, returns taken off'
);
select results_eq(
  $$ select name_en from public.report_top_products(
       '7e000000-0000-4000-8000-000000000001', '2026-11-10', '2026-11-11', 'profit', 1) $$,
  $$ values ('Case') $$,
  'top products by profit, limited'
);

-- Oldest unpaid first. Days are counted to today in Cairo.
select results_eq(
  $$ select name, balance, oldest_unpaid_days, total_balance, debtors
     from public.report_receivables('7e000000-0000-4000-8000-000000000001') $$,
  $$ values
       ('Nadia', 100000::bigint,
        ((now() at time zone 'Africa/Cairo')::date - date '2026-09-01'),
        120000::bigint, 2::bigint),
       ('Mahmoud', 20000::bigint,
        ((now() at time zone 'Africa/Cairo')::date - date '2026-11-01'),
        120000::bigint, 2::bigint) $$,
  'receivables: who owes, oldest unpaid first; paid, owed-to and archived left out'
);
select results_eq(
  $$ select name from public.report_receivables('7e000000-0000-4000-8000-000000000001', 1) $$,
  $$ values ('Nadia') $$,
  'receivables, limited'
);

-- Another shop's numbers: nothing. (Ahmed is not in demo shop B.)
select is_empty(
  $$ select * from public.report_sales_summary(
       '5b000000-0000-4000-8000-00000000000b', '2026-01-01', '2026-12-31') $$,
  'another shop: no summary'
);
select is_empty(
  $$ select * from public.report_top_products(
       '5b000000-0000-4000-8000-00000000000b', '2026-01-01', '2026-12-31') $$,
  'another shop: no top products'
);
select is_empty(
  $$ select * from public.report_receivables('5b000000-0000-4000-8000-00000000000b') $$,
  'another shop: no receivables'
);

select * from finish();
rollback;
