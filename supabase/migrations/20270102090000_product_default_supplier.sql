-- T-PUR-1: a product's default supplier. "Create purchase order" on the
-- low-stock list fills an order with the low products of one supplier.
-- Only a contact of the same shop (the foreign key) that is a supplier
-- ("supplier" or "both") and still active when it is picked (the trigger).
-- Contacts are never deleted (they are archived), so no "on delete".
alter table public.products add column default_supplier_id uuid;

alter table public.products
  add constraint products_shop_id_default_supplier_id_fkey
  foreign key (shop_id, default_supplier_id)
  references public.contacts (shop_id, id);

create index products_default_supplier_idx
  on public.products (shop_id, default_supplier_id)
  where default_supplier_id is not null;

-- Owners and managers already write products (RLS); now this column too.
grant insert (default_supplier_id), update (default_supplier_id)
  on public.products to authenticated;

create function private.check_default_supplier()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only when it is picked: a supplier archived later stays where it was.
  if new.default_supplier_id is null
     or (tg_op = 'UPDATE'
         and new.default_supplier_id is not distinct from old.default_supplier_id)
  then
    return new;
  end if;
  if not exists (
    select 1 from public.contacts c
    where c.shop_id = new.shop_id
      and c.id = new.default_supplier_id
      and c.type in ('supplier', 'both')
      and c.is_active
  ) then
    raise exception 'supplier_not_found' using errcode = '23503';
  end if;
  return new;
end;
$$;

revoke execute on function private.check_default_supplier() from public;

create trigger check_default_supplier
  before insert or update of default_supplier_id on public.products
  for each row execute function private.check_default_supplier();

-- create_product (T-UX-4) also takes the default supplier now. The same
-- function otherwise: one call, the product, its cost and its opening stock.
create or replace function public.create_product(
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
    sale_price, min_stock, default_supplier_id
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
    coalesce((p_product ->> 'min_stock')::numeric, 0),
    (p_product ->> 'default_supplier_id')::uuid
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
