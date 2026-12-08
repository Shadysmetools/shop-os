-- T-INV-4 part 2: the low-stock list (/app/low-stock) and its menu badge.
--
-- One row per open alert, with the product's name and unit, TODAY's on hand
-- (the sum of the ledger, not the stock when the alert opened) and today's
-- min stock. Oldest first.
--
-- It applies the low rule again (active, min stock > 0, on hand <= min), so
-- an alert row nobody closed (a listener failed, or stock changed in the
-- minute between this migration and the new code) never shows a product
-- that isn't low. The badge counts this same list, so they always agree.
--
-- security invoker: it runs with the caller's rights, so RLS on
-- stock_alerts, products and stock_movements decides what comes back. A
-- member of another shop gets an empty list, never an error that says the
-- shop exists.
create function public.open_stock_alerts(p_shop_id uuid)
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
security invoker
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
  ) l
  where l.is_active
    and l.min_stock > 0
    and l.on_hand <= l.min_stock
  order by l.since, l.id;
$$;

revoke execute on function public.open_stock_alerts(uuid) from public, anon;
grant execute on function public.open_stock_alerts(uuid) to authenticated;
