-- T-UX-2 (#111): the numbers for the home screen and the products list.
-- Both are read-only SQL functions that run as the caller (security invoker),
-- so RLS decides what comes back: another shop's id gives zeros / no rows.

-- ---------------------------------------------------------------------------
-- shop_home_summary: ONE row for the home cards.
--   product_count   active products
--   low_stock_count active products with min stock > 0 and on hand <= min
--                   (the same rule as open_stock_alerts, so the card and the
--                   Low stock page agree)
--   stock_value     on hand x cost price (product_costs), in piastres,
--                   summed over active products. NULL unless the caller is an owner or manager:
--                   a cashier gets no cost-based money, decided here and not
--                   only in the UI.
-- On hand comes from the ledger (sum of stock_movements), grouped once.
-- ---------------------------------------------------------------------------
create function public.shop_home_summary(p_shop_id uuid)
returns table (
  product_count integer,
  low_stock_count integer,
  stock_value bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with on_hand as (
    select m.product_id, sum(m.qty) as qty
    from public.stock_movements m
    where m.shop_id = p_shop_id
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
  where p.shop_id = p_shop_id and p.is_active;
$$;

revoke execute on function public.shop_home_summary(uuid) from public, anon;
grant execute on function public.shop_home_summary(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- stock_on_hand_many: on hand for a page of products in ONE query (the
-- products list), instead of one stock_on_hand call per row. Products with
-- no movements come back as 0; ids of another shop are not returned.
-- ---------------------------------------------------------------------------
create function public.stock_on_hand_many(p_shop_id uuid, p_product_ids uuid[])
returns table (product_id uuid, on_hand numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.id, coalesce(sum(m.qty), 0)
  from public.products p
  left join public.stock_movements m
    on m.shop_id = p.shop_id and m.product_id = p.id
  where p.shop_id = p_shop_id and p.id = any (p_product_ids)
  group by p.id;
$$;

revoke execute on function public.stock_on_hand_many(uuid, uuid[]) from public, anon;
grant execute on function public.stock_on_hand_many(uuid, uuid[]) to authenticated;
