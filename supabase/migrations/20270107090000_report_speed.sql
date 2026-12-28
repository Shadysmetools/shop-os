-- T-REP-5 (#44): faster reports and home screen with 50,000 invoices
-- (measured with supabase/perf/big-shop.sql, checked by `pnpm perf:check`).
-- Four functions and one new index. What the functions return to a
-- logged-in user stays the same.
--
-- 1. shop_home_summary ran as the caller, so RLS checked
--    private.is_member(shop_id) once for EVERY stock movement (126k calls,
--    0.72 of its 0.76 s). Now it runs as its owner (security definer, like
--    contacts_owing and the report functions) and checks membership ONCE.
--    Same answers: another shop's id still gives zeros and no value; stock
--    value only for an owner or manager.
--    open_stock_alerts (the low-stock list and the menu badge on EVERY page
--    of an owner or manager) had the same cost: is_member per stock line
--    of each low product. Same fix; another shop's id still gives no rows.
--    (Called with the secret key, which has no user, both now give
--    nothing; nothing calls them that way.)
-- 2. report_sales_summary and report_top_products joined products (and
--    categories) by id only, so the planner read the whole products table
--    of every shop. With p.shop_id = p_shop_id it uses (shop_id, ...)
--    indexes and reads only this shop's products.
-- 3. product_costs had no index starting with shop_id (only product_id),
--    so shop_home_summary, planned once for any shop, read every shop's
--    costs. The hint of the ticket: composite indexes start with shop_id.
--    (A small table today: building it takes a moment.)

-- 3. ------------------------------------------------------------------------
create index product_costs_shop_product_idx
  on public.product_costs (shop_id, product_id);

-- 1. ------------------------------------------------------------------------
create or replace function public.shop_home_summary(p_shop_id uuid)
returns table (
  product_count integer,
  low_stock_count integer,
  stock_value bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with on_hand as (
    select m.product_id, sum(m.qty) as qty
    from public.stock_movements m
    -- Membership once (its argument is not a column, so Postgres checks it
    -- once for the query, not per row).
    where m.shop_id = p_shop_id and private.is_member(p_shop_id)
    group by m.product_id
  )
  select
    count(*)::integer,
    (count(*) filter (
      where p.min_stock > 0 and coalesce(o.qty, 0) <= p.min_stock
    ))::integer,
    case
      when private.has_role(p_shop_id, '{owner,manager}')
      then coalesce(sum(round(greatest(coalesce(o.qty, 0), 0) * c.cost_price)), 0)::bigint
    end
  from public.products p
  left join on_hand o on o.product_id = p.id
  left join public.product_costs c on c.shop_id = p.shop_id and c.product_id = p.id
  where p.shop_id = p_shop_id and p.is_active and private.is_member(p_shop_id);
$$;

create or replace function public.open_stock_alerts(p_shop_id uuid)
returns table (
  product_id uuid,
  name_ar text,
  name_en text,
  unit text,
  on_hand numeric,
  min_stock numeric,
  since timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.product_id, l.name_ar, l.name_en, l.unit, l.on_hand, l.min_stock, l.since
  from (
    select
      a.id,
      a.product_id,
      p.name_ar,
      p.name_en,
      p.unit,
      p.is_active,
      coalesce((
        select sum(m.qty)
        from public.stock_movements m
        where m.shop_id = a.shop_id and m.product_id = a.product_id
      ), 0) as on_hand,
      p.min_stock,
      a.created_at as since
    from public.stock_alerts a
    join public.products p on p.shop_id = a.shop_id and p.id = a.product_id
    where a.shop_id = p_shop_id
      and a.resolved_at is null
      and private.is_member(p_shop_id) -- once, not per row
  ) l
  where l.is_active
    and l.min_stock > 0
    and l.on_hand <= l.min_stock
  order by l.since, l.id;
$$;

-- 2. ------------------------------------------------------------------------
create or replace function public.report_sales_summary(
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
    left join public.products p
      on p.shop_id = p_shop_id and p.id = l.product_id
    left join public.categories c
      on c.shop_id = p_shop_id and c.id = p.category_id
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

create or replace function public.report_top_products(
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
  join public.products p on p.shop_id = p_shop_id and p.id = l.product_id
  group by l.product_id, p.name_ar, p.name_en
  order by
    case when p_sort = 'profit' then sum(l.revenue) - sum(l.cost) end desc,
    sum(l.qty) desc, sum(l.revenue) desc, l.product_id
  limit p_limit;
end;
$$;
