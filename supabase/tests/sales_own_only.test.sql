-- T-REP-3 (D4): a cashier sees only the sales they made; the owner and a
-- manager see every seller's. Checked on every table that follows a sale
-- (lines, payments, returns, reservations, approvals) and on the functions
-- a cashier could call with another seller's invoice.
--
-- One shop: Ahmed (owner, from supabase/seed.sql), Hoda (manager), Karim and
-- Sara (cashiers). Karim and Sara each have an invoice (a line, a payment,
-- a return) and an order (a reservation, an approval). Written straight into
-- the tables with the triggers off. Run with `pnpm test:rls`. Rolled back.

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

set local session_replication_role = replica;

insert into auth.users (id, email) values
  ('d4000000-0000-4000-8000-0000000000a2', 'd4-hoda@example.com'),
  ('d4000000-0000-4000-8000-0000000000a3', 'd4-karim@example.com'),
  ('d4000000-0000-4000-8000-0000000000a4', 'd4-sara@example.com');
insert into public.shops (id, name) values
  ('d4000000-0000-4000-8000-000000000001', 'D4 shop');
insert into public.shop_members (shop_id, user_id, role) values
  ('d4000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'owner'),
  ('d4000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-0000000000a2', 'manager'),
  ('d4000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-0000000000a3', 'cashier'),
  ('d4000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-0000000000a4', 'cashier');
insert into public.products (id, shop_id, name_en, unit, sale_price) values
  ('d4000000-0000-4000-8000-0000000000b1', 'd4000000-0000-4000-8000-000000000001',
   'Tea', 'piece', 10000);

-- Per cashier: invoice <n>1 and order <n>2. Karim is 3, Sara is 4.
create function pg_temp.sales_of(p_n int, p_name text) returns void language sql as $$
  insert into public.sales_documents (
    id, shop_id, type, number, status, total, created_by, created_by_name,
    created_at
  ) values
    (('d4000000-0000-4000-8000-0000000001' || p_n || '1')::uuid,
     'd4000000-0000-4000-8000-000000000001', 'invoice', 'I-' || p_n, 'posted',
     20000, ('d4000000-0000-4000-8000-0000000000a' || p_n)::uuid, p_name, now()),
    (('d4000000-0000-4000-8000-0000000001' || p_n || '2')::uuid,
     'd4000000-0000-4000-8000-000000000001', 'order', 'O-' || p_n, 'confirmed',
     10000, ('d4000000-0000-4000-8000-0000000000a' || p_n)::uuid, p_name, now());
  insert into public.sales_lines (
    shop_id, document_id, position, product_id, name_en, unit, qty,
    unit_price, line_total, unit_cost
  ) values
    ('d4000000-0000-4000-8000-000000000001',
     ('d4000000-0000-4000-8000-0000000001' || p_n || '1')::uuid, 1,
     'd4000000-0000-4000-8000-0000000000b1', 'Tea', 'piece', 2, 10000, 20000, 6000),
    ('d4000000-0000-4000-8000-000000000001',
     ('d4000000-0000-4000-8000-0000000001' || p_n || '2')::uuid, 1,
     'd4000000-0000-4000-8000-0000000000b1', 'Tea', 'piece', 1, 10000, 10000, null);
  insert into public.payments (shop_id, document_id, direction, method, amount)
  values ('d4000000-0000-4000-8000-000000000001',
          ('d4000000-0000-4000-8000-0000000001' || p_n || '1')::uuid,
          'in', 'cash', 20000);
  insert into public.sales_returns (
    id, shop_id, document_id, reason, amount, refund, refund_method
  ) values (
    ('d4000000-0000-4000-8000-0000000002' || p_n || '1')::uuid,
    'd4000000-0000-4000-8000-000000000001',
    ('d4000000-0000-4000-8000-0000000001' || p_n || '1')::uuid,
    'faulty', 10000, 10000, 'cash'
  );
  insert into public.sales_return_lines (shop_id, return_id, document_id, product_id, qty)
  values ('d4000000-0000-4000-8000-000000000001',
          ('d4000000-0000-4000-8000-0000000002' || p_n || '1')::uuid,
          ('d4000000-0000-4000-8000-0000000001' || p_n || '1')::uuid,
          'd4000000-0000-4000-8000-0000000000b1', 1);
  insert into public.stock_reservations (shop_id, order_id, product_id, qty)
  values ('d4000000-0000-4000-8000-000000000001',
          ('d4000000-0000-4000-8000-0000000001' || p_n || '2')::uuid,
          'd4000000-0000-4000-8000-0000000000b1', 1);
  insert into public.approvals (shop_id, document_id, discount_pct, status)
  values ('d4000000-0000-4000-8000-000000000001',
          ('d4000000-0000-4000-8000-0000000001' || p_n || '2')::uuid, 25, 'pending');
$$;
select pg_temp.sales_of(3, 'Karim');
select pg_temp.sales_of(4, 'Sara');

set local session_replication_role = origin;

create function pg_temp.log_in(p_user uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true);
  select set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true
  );
$$;

-- Whose sales rows can the logged-in person read, table by table? Each row
-- named by the seller of its sale: "Karim" or "Sara".
create function pg_temp.sellers_seen() returns table (tbl text, sellers text)
language sql as $$
  with seen (tbl, doc) as (
    select 'sales_documents', id from public.sales_documents
      where shop_id = 'd4000000-0000-4000-8000-000000000001'
    union all select 'sales_lines', document_id from public.sales_lines
      where shop_id = 'd4000000-0000-4000-8000-000000000001'
    union all select 'payments', document_id from public.payments
      where shop_id = 'd4000000-0000-4000-8000-000000000001'
    union all select 'sales_returns', document_id from public.sales_returns
      where shop_id = 'd4000000-0000-4000-8000-000000000001'
    union all select 'sales_return_lines', document_id from public.sales_return_lines
      where shop_id = 'd4000000-0000-4000-8000-000000000001'
    union all select 'stock_reservations', order_id from public.stock_reservations
      where shop_id = 'd4000000-0000-4000-8000-000000000001'
    union all select 'approvals', document_id from public.approvals
      where shop_id = 'd4000000-0000-4000-8000-000000000001'
  )
  select tbl,
    string_agg(distinct case substr(doc::text, 35, 1)
      when '3' then 'Karim' when '4' then 'Sara' end, ',')
  from seen group by tbl order by tbl
$$;

create function pg_temp.everyone() returns table (tbl text, sellers text)
language sql as $$
  select t, 'Karim,Sara' from unnest(array[
    'approvals', 'payments', 'sales_documents', 'sales_lines',
    'sales_return_lines', 'sales_returns', 'stock_reservations'
  ]) t order by t
$$;

-- Every table whose rows belong to a sale is checked here: sales_documents,
-- and every public table with a foreign key to it, or to such a table (a
-- return line points at a return). A new one fails this until it is added
-- to everyone() above. (Tables that only mention a sale by id, with no
-- foreign key, are not found this way: see PRD 01 "D4 in the database".)
select set_eq(
  $$ with recursive follows (tbl) as (
       select 'public.sales_documents'::regclass
       union
       select c.conrelid::regclass
       from pg_constraint c
       join follows f on c.confrelid = f.tbl
       where c.contype = 'f'
     )
     select replace(tbl::text, 'public.', '') from follows $$,
  $$ select tbl from pg_temp.everyone() $$,
  'every table whose rows belong to a sale is in this test'
);

select pg_temp.log_in('d4000000-0000-4000-8000-0000000000a3');
select results_eq(
  $$ select * from pg_temp.sellers_seen() $$,
  $$ select tbl, 'Karim' from pg_temp.everyone() $$,
  'cashier Karim reads only his own sales, on every table'
);
select is_empty(
  $$ select 1 from public.sales_documents
     where id = 'd4000000-0000-4000-8000-000000000141' $$,
  'cashier Karim asking for Sara''s invoice by its id: nothing'
);
select throws_ok(
  $$ select public.add_invoice_payment(
       'd4000000-0000-4000-8000-000000000001', gen_random_uuid(),
       'd4000000-0000-4000-8000-000000000141', 'cash', 100, null) $$,
  'PT404', null, 'cashier Karim can''t take a payment on Sara''s invoice'
);
select throws_ok(
  $$ select public.return_sale(
       'd4000000-0000-4000-8000-000000000001', gen_random_uuid(),
       'd4000000-0000-4000-8000-000000000141',
       '[{"product_id": "d4000000-0000-4000-8000-0000000000b1", "qty": 1}]',
       'faulty', 'cash', 10000) $$,
  'PT404', null, 'cashier Karim can''t return Sara''s invoice (he asks the owner or a manager)'
);
select is_empty(
  $$ select * from public.sale_approval(
       'd4000000-0000-4000-8000-000000000001',
       'd4000000-0000-4000-8000-000000000142') $$,
  'cashier Karim can''t read the approval on Sara''s order'
);
select results_eq(
  $$ select label, sales from public.report_sales_summary(
       'd4000000-0000-4000-8000-000000000001',
       (now() at time zone 'Africa/Cairo')::date,
       (now() at time zone 'Africa/Cairo')::date, 'seller') $$,
  $$ values ('Karim', 10000::bigint) $$,
  'cashier Karim''s report: his own sales only (200.00 sold, 100.00 back)'
);

select pg_temp.log_in('d4000000-0000-4000-8000-0000000000a4');
select results_eq(
  $$ select * from pg_temp.sellers_seen() $$,
  $$ select tbl, 'Sara' from pg_temp.everyone() $$,
  'cashier Sara reads only her own sales, on every table'
);

select pg_temp.log_in('d4000000-0000-4000-8000-0000000000a2');
select results_eq(
  $$ select * from pg_temp.sellers_seen() $$,
  $$ select * from pg_temp.everyone() $$,
  'manager Hoda reads every seller''s sales'
);

select pg_temp.log_in('a0000000-0000-4000-8000-000000000001');
select results_eq(
  $$ select * from pg_temp.sellers_seen() $$,
  $$ select * from pg_temp.everyone() $$,
  'owner Ahmed reads every seller''s sales'
);
select results_eq(
  $$ select label, sales from public.report_sales_summary(
       'd4000000-0000-4000-8000-000000000001',
       (now() at time zone 'Africa/Cairo')::date,
       (now() at time zone 'Africa/Cairo')::date, 'seller') $$,
  $$ values ('Karim', 10000::bigint), ('Sara', 10000::bigint) $$,
  'owner Ahmed''s report: every seller'
);

select * from finish();
rollback;
