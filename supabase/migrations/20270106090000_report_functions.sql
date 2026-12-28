-- T-REP-1: the report numbers, as database functions (PRD 06).
--
-- One place for every number: the dashboard (T-REP-2), the exports (T-REP-4)
-- and the AI assistant's tools (SO-M7) all call these, so they always agree.
--
--   report_sales_summary  sales, cost, profit, margin, invoices; one total, or
--                         per day, product, category or seller
--   report_top_products   by quantity or by profit
--   report_receivables    who owes the shop, oldest unpaid first
--
-- Words (PRD 06):
--   sales  = what posted invoices charged, discounts in, minus what came back
--            (on the day it came back)
--   cost   = what those goods cost when they were sold (sales_lines.unit_cost,
--            saved on the invoice, so buying stock later changes no old profit)
--   profit = sales - cost;  margin % = profit / sales × 100
--
-- Security definer, not invoker (the PRD hint): unit_cost can't be read by any
-- logged-in user (T-INV-8, column grants), so RLS alone can't give an owner
-- his profit. Each function checks for itself, like contacts_owing:
--   - not a member of the shop: no rows
--   - owner or manager: every seller, with cost and profit
--   - cashier: only the sales they made (D4), and no cost or profit (T-INV-8)

-- ---------------------------------------------------------------------------
-- 1. The shop's time zone. A report's "day" is a day there (PRD 06 hint 2).
--    Nobody can change it yet: no screen, and no update grant.
-- ---------------------------------------------------------------------------
create function private.is_time_zone(p_name text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  perform now() at time zone p_name;
  return true;
exception when others then
  return false;
end;
$$;

alter table public.shops
  add column timezone text not null default 'Africa/Cairo'
    constraint shops_timezone_check check (private.is_time_zone(timezone));
grant select (timezone) on public.shops to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The sales lines of a period: what every report adds up.
--
--   One row per invoice line (plus) and per returned product (minus):
--   at, document_id, product_id, seller_id, seller_name, is_return,
--   qty, revenue, cost   (money in piastres)
--
--   An invoice's total has the whole-sale discount in it; its lines don't.
--   So the total is shared over the lines by their worth (line_total), each
--   rounded so the lines always add up to the total exactly:
--     line i gets round(total × worth up to i / all worth)
--               - round(total × worth before i / all worth)
--   A return's amount is shared the same way over the products in it, by
--   the worth of what came back (line_total × qty back / qty sold).
--   cost = round(unit_cost × qty); a line sold with no cost counts 0.
--
--   Only posted invoices: a cancelled invoice, an order, a quotation or a
--   pending one never counts. A return counts on the day it was made, against
--   the seller of its invoice.
-- ---------------------------------------------------------------------------
create function private.report_lines(
  p_shop_id uuid,
  p_from timestamptz, -- included
  p_to timestamptz, -- not included
  p_seller uuid -- null = every seller
)
returns table (
  at timestamptz,
  document_id uuid,
  product_id uuid,
  seller_id uuid,
  seller_name text,
  is_return boolean,
  qty numeric,
  revenue bigint,
  cost bigint
)
language sql
stable
set search_path = ''
as $$
  with sold as (
    select
      d.created_at, d.id as document_id, l.product_id, d.created_by,
      d.created_by_name, l.qty, l.unit_cost, d.total, l.line_total,
      sum(l.line_total) over (
        partition by l.document_id order by l.position
      ) as worth_to_here,
      sum(l.line_total) over (partition by l.document_id) as worth
    from public.sales_documents d
    join public.sales_lines l on l.document_id = d.id
    where d.shop_id = p_shop_id
      and d.type = 'invoice'
      and d.status = 'posted'
      and d.created_at >= p_from and d.created_at < p_to
      and (p_seller is null or d.created_by = p_seller)
  ),
  back as (
    select
      r.created_at, r.document_id, rl.product_id, d.created_by,
      d.created_by_name, rl.qty, l.unit_cost, r.amount,
      l.line_total * rl.qty / l.qty as value,
      sum(l.line_total * rl.qty / l.qty) over (
        partition by r.id order by l.position
      ) as value_to_here,
      sum(l.line_total * rl.qty / l.qty) over (partition by r.id) as all_value
    from public.sales_returns r
    join public.sales_documents d on d.id = r.document_id
    join public.sales_return_lines rl on rl.return_id = r.id
    join public.sales_lines l
      on l.document_id = r.document_id and l.product_id = rl.product_id
    where r.shop_id = p_shop_id
      and d.status = 'posted'
      and r.created_at >= p_from and r.created_at < p_to
      and (p_seller is null or d.created_by = p_seller)
  )
  select
    created_at, document_id, product_id, created_by, created_by_name, false,
    qty,
    case when worth = 0 then 0
      else (round(total::numeric * worth_to_here / worth)
        - round(total::numeric * (worth_to_here - line_total) / worth))::bigint
    end,
    round(coalesce(unit_cost, 0) * qty)::bigint
  from sold
  union all
  select
    created_at, document_id, product_id, created_by, created_by_name, true,
    -qty,
    case when all_value = 0 then 0
      else -(round(amount * value_to_here / all_value)
        - round(amount * (value_to_here - value) / all_value))::bigint
    end,
    -round(coalesce(unit_cost, 0) * qty)::bigint
  from back
$$;

-- The start of p_from and the end of p_to, in the shop's time zone.
create function private.report_period(p_shop_id uuid, p_from date, p_to date)
returns table (starts timestamptz, ends timestamptz, tz text)
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'report_range_invalid' using errcode = 'P0001';
  end if;
  return query
    select p_from::timestamp at time zone s.timezone,
           (p_to + 1)::timestamp at time zone s.timezone,
           s.timezone
    from public.shops s
    where s.id = p_shop_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. report_sales_summary(shop, from, to, group_by)
--    from and to are days in the shop's time zone, both included.
--    group_by: total (one row, also when nothing was sold), day, product,
--    category or seller. Each row: key, label (English name, else Arabic),
--    label_ar (Arabic name, else English), sales, cost, profit,
--    margin_pct (profit / sales × 100, 2 decimals; null unless sales > 0) and
--    invoices (how many posted invoices; a return doesn't make one).
--    Days come oldest first, the others biggest sales first.
-- ---------------------------------------------------------------------------
create function public.report_sales_summary(
  p_shop_id uuid,
  p_from date,
  p_to date,
  p_group_by text default 'total'
)
returns table (
  key text,
  label text,
  label_ar text,
  sales bigint,
  cost bigint,
  profit bigint,
  margin_pct numeric,
  invoices bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_period record;
  v_all boolean; -- owner or manager: every seller, and the costs
begin
  if p_group_by is null
    or p_group_by not in ('total', 'day', 'product', 'category', 'seller') then
    raise exception 'report_group_invalid' using errcode = 'P0001';
  end if;
  select * into v_period from private.report_period(p_shop_id, p_from, p_to);
  if not private.is_member(p_shop_id) then
    return;
  end if;
  v_all := private.has_role(p_shop_id, '{owner,manager}');

  return query
  with lines as (
    select
      case p_group_by
        when 'total' then 'total'
        when 'day' then to_char(l.at at time zone v_period.tz, 'YYYY-MM-DD')
        when 'product' then l.product_id::text
        when 'category' then p.category_id::text
        when 'seller' then l.seller_id::text
      end as key,
      case p_group_by
        when 'product' then coalesce(p.name_en, p.name_ar)
        when 'category' then c.name
        when 'seller' then l.seller_name
      end as label,
      case p_group_by
        when 'product' then coalesce(p.name_ar, p.name_en)
        when 'category' then c.name
        when 'seller' then l.seller_name
      end as label_ar,
      l.document_id, l.is_return, l.revenue, l.cost
    from private.report_lines(
      p_shop_id, v_period.starts, v_period.ends,
      case when v_all then null else auth.uid() end
    ) l
    left join public.products p on p.id = l.product_id
    left join public.categories c on c.id = p.category_id
  ),
  groups as (
    select
      lines.key, max(lines.label) as label, max(lines.label_ar) as label_ar,
      sum(lines.revenue)::bigint as sales,
      sum(lines.cost)::bigint as cost,
      count(distinct lines.document_id) filter (where not lines.is_return)
        as invoices
    from lines
    -- A seller whose account is gone has no id (key null): kept apart by
    -- the name saved on the invoice.
    group by lines.key, case when lines.key is null then lines.label end
    -- "total" is one row, also when nothing was sold.
    union all
    select 'total', null, null, 0, 0, 0
    where p_group_by = 'total' and not exists (select 1 from lines)
  )
  select
    g.key, g.label, g.label_ar, g.sales,
    case when v_all then g.cost end,
    case when v_all then g.sales - g.cost end,
    -- No margin on a day that is only returns (sales at or below 0).
    case when v_all and g.sales > 0
      then round((g.sales - g.cost) * 100.0 / g.sales, 2) end,
    g.invoices
  from groups g
  order by
    case when p_group_by = 'day' then g.key end,
    g.sales desc, g.key, g.label;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. report_top_products(shop, from, to, sort, limit)
--    Per product: qty (sold minus returned), sales, profit, as in the
--    summary. sort: qty (default) or profit (owner and manager: a cashier
--    has no profit). limit: 1 to 100 (default 10).
-- ---------------------------------------------------------------------------
create function public.report_top_products(
  p_shop_id uuid,
  p_from date,
  p_to date,
  p_sort text default 'qty',
  p_limit int default 10
)
returns table (
  product_id uuid,
  name_ar text,
  name_en text,
  qty numeric,
  sales bigint,
  profit bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_period record;
  v_all boolean;
begin
  if p_sort is null or p_sort not in ('qty', 'profit') then
    raise exception 'report_sort_invalid' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'report_limit_invalid' using errcode = 'P0001';
  end if;
  select * into v_period from private.report_period(p_shop_id, p_from, p_to);
  if not private.is_member(p_shop_id) then
    return;
  end if;
  v_all := private.has_role(p_shop_id, '{owner,manager}');
  if p_sort = 'profit' and not v_all then
    raise exception 'report_manager_only' using errcode = '42501';
  end if;

  return query
  select
    l.product_id, p.name_ar, p.name_en,
    sum(l.qty),
    sum(l.revenue)::bigint,
    case when v_all then (sum(l.revenue) - sum(l.cost))::bigint end
  from private.report_lines(
    p_shop_id, v_period.starts, v_period.ends,
    case when v_all then null else auth.uid() end
  ) l
  join public.products p on p.id = l.product_id
  group by l.product_id, p.name_ar, p.name_en
  order by
    case when p_sort = 'profit' then sum(l.revenue) - sum(l.cost) end desc,
    sum(l.qty) desc, sum(l.revenue) desc, l.product_id
  limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. report_receivables(shop, limit)
--    Active contacts who owe the shop (balance > 0, the sign rule of
--    contact_ledger), like "Who owes me". Every member sees balances (PRD 03).
--    oldest_unpaid_days, in days in the shop's time zone, worked out in 3 steps:
--    a. Each invoice is netted with what belongs to it: its payments, its
--       returns and its cancel. A sale paid at the counter, cancelled or
--       brought back nets to 0: it is not a debt. Every other line (an
--       opening balance, a payment of no invoice) stands alone.
--    b. What is left of each, dated when it started, is a debt (above 0) or
--       a credit (below 0). Credits pay the oldest debts first, so what is
--       still owed is the newest debts.
--    c. Going back from the newest debt until they add up to the balance,
--       the last one reached is the oldest unpaid.
--    Oldest unpaid first (PRD 06 REP-3), then the biggest. total_balance and
--    debtors are for all of them, not just the ones returned.
-- ---------------------------------------------------------------------------
create function public.report_receivables(p_shop_id uuid, p_limit int default 5)
returns table (
  contact_id uuid,
  name text,
  balance bigint,
  oldest_unpaid_days int,
  total_balance bigint,
  debtors bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
begin
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'report_limit_invalid' using errcode = 'P0001';
  end if;
  if not private.is_member(p_shop_id) then
    return;
  end if;
  select s.timezone into v_tz from public.shops s where s.id = p_shop_id;

  return query
  with owing as (
    select l.contact_id, sum(l.amount)::bigint as balance
    from public.contact_ledger l
    join public.contacts c on c.shop_id = p_shop_id and c.id = l.contact_id
    where l.shop_id = p_shop_id and c.is_active
    group by l.contact_id
    having sum(l.amount) > 0
  ),
  -- a. The invoice each line belongs to, if any.
  lines as (
    select
      l.contact_id, l.seq, l.amount, l.created_at,
      case l.ref_type
        when 'invoice' then l.ref_id
        when 'payment' then (
          select p.document_id from public.payments p
          where p.shop_id = p_shop_id and p.id = l.ref_id)
        when 'return' then (
          select r.document_id from public.sales_returns r
          where r.shop_id = p_shop_id and r.id = l.ref_id)
      end as invoice_id
    from owing o
    join public.contact_ledger l
      on l.shop_id = p_shop_id and l.contact_id = o.contact_id
  ),
  -- b. What is left of each invoice (or lone line), from when it started.
  items as (
    select
      ln.contact_id, sum(ln.amount) as amount,
      min(ln.created_at) as at, min(ln.seq) as seq
    from lines ln
    group by ln.contact_id, coalesce(ln.invoice_id::text, 'line ' || ln.seq)
  ),
  debts as (
    select
      o.contact_id, o.balance, i.amount, i.at,
      -- This debt and every newer one, added up.
      sum(i.amount) over (
        partition by o.contact_id
        order by i.at desc, i.seq desc
      ) as this_and_newer
    from owing o
    join items i on i.contact_id = o.contact_id
    where i.amount > 0
  ),
  oldest as (
    -- The newer debts alone don't make up the balance: this one is unpaid.
    select d.contact_id, min(d.at) as at
    from debts d
    where d.this_and_newer - d.amount < d.balance
    group by d.contact_id
  )
  select
    o.contact_id, c.name, o.balance,
    ((now() at time zone v_tz)::date - (od.at at time zone v_tz)::date)::int,
    (sum(o.balance) over ())::bigint,
    count(*) over ()
  from owing o
  join public.contacts c on c.shop_id = p_shop_id and c.id = o.contact_id
  join oldest od on od.contact_id = o.contact_id
  order by od.at, o.balance desc, o.contact_id
  limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Who may call them: logged-in users. They check the rest themselves.
-- ---------------------------------------------------------------------------
revoke execute on function
  public.report_sales_summary(uuid, date, date, text),
  public.report_top_products(uuid, date, date, text, int),
  public.report_receivables(uuid, int)
  from public, anon;
grant execute on function
  public.report_sales_summary(uuid, date, date, text),
  public.report_top_products(uuid, date, date, text, int),
  public.report_receivables(uuid, int)
  to authenticated;
