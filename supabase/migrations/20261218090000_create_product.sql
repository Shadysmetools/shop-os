-- T-UX-4 (#113): add a product WITH its opening quantity, in one step.
--
-- create_product(shop, product, cost, opening): the product, its cost and
-- (if opening > 0) its "opening" stock line, in ONE transaction. If the
-- opening quantity is refused (negative, too many decimals, 2.5 pieces),
-- the product is not created either: never half-saved.
--
-- SECURITY INVOKER on purpose: it runs as the caller, so RLS still decides
-- who may add a product and set its cost (owner or manager of that shop),
-- exactly like the form did before. The opening line goes through
-- adjust_stock, with all of its rules (it checks the caller's role too).
--
-- p_product has the products columns the app already sends (name_ar,
-- name_en, sku, barcode, category_id, unit, sale_price, min_stock).

create function public.create_product(
  p_shop_id uuid,
  p_product jsonb,
  p_cost bigint default 0,
  p_opening numeric default 0
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_opening is null or p_opening = 'NaN' or p_opening < 0 then
    raise exception 'stock_qty_invalid' using errcode = '22023';
  end if;

  insert into public.products (
    shop_id, name_ar, name_en, sku, barcode, category_id, unit,
    sale_price, min_stock
  )
  values (
    p_shop_id,
    p_product ->> 'name_ar',
    p_product ->> 'name_en',
    p_product ->> 'sku',
    p_product ->> 'barcode',
    (p_product ->> 'category_id')::uuid,
    coalesce(p_product ->> 'unit', 'piece'),
    coalesce((p_product ->> 'sale_price')::bigint, 0),
    coalesce((p_product ->> 'min_stock')::numeric, 0)
  )
  returning id into v_id;

  -- A trigger already made the cost row (0): set the real cost.
  update public.product_costs
  set cost_price = coalesce(p_cost, 0)
  where product_id = v_id;

  if p_opening > 0 then
    perform public.adjust_stock(v_id, 'opening', p_opening, null, null);
  end if;

  return v_id;
end;
$$;

revoke execute on function public.create_product(uuid, jsonb, bigint, numeric)
  from public, anon;
grant execute on function public.create_product(uuid, jsonb, bigint, numeric)
  to authenticated;
