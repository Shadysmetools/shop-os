-- T-SAL-3: the quick sale (PRD 04 "Two ways to sell"). A customer at the
-- counter: no quotation and no order, the invoice is posted at once.
--
-- A quick sale is an invoice without a source_id. It is always cash, paid in
-- full: payments, card and credit come with SAL-4, which can record the
-- payment of these from that rule.

-- The stock of a posted invoice goes out. Lock the products and check the
-- stock first. (Moved out of create_sales_invoice, so there is one copy.)
create function private.deliver_invoice(p_invoice_id uuid)
returns void
language sql
set search_path = ''
as $$
  insert into public.stock_movements
    (shop_id, product_id, qty, type, ref_type, ref_id, created_by)
  select shop_id, product_id, -qty, 'sale', 'sale', document_id, auth.uid()
  from public.sales_lines
  where document_id = p_invoice_id
  order by position;
$$;

-- As before, with deliver_invoice.
create or replace function public.create_sales_invoice(p_shop_id uuid, p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.sales_documents := private.lock_sale(p_shop_id, p_order_id);
  v_invoice uuid;
begin
  if v_doc.type <> 'order' or v_doc.status <> 'confirmed' then
    raise exception 'sale_move_not_allowed' using errcode = 'P0001';
  end if;
  perform private.lock_sale_products(p_shop_id, p_order_id);
  perform private.check_sale_stock(p_order_id, false);

  update public.sales_documents set status = 'invoiced' where id = p_order_id;
  perform private.release_order_stock(p_order_id);
  v_invoice := private.copy_sale(v_doc, 'invoice', 'posted');
  perform private.deliver_invoice(v_invoice);
  return v_invoice;
end;
$$;

-- ---------------------------------------------------------------------------
-- quick_sale: posts the invoice and takes the stock out, all or nothing.
--   p_id:    made by the app, so the same sale sent twice is saved once.
--   p_lines: [{product_id, qty}], in order. Never a price.
--   p_total: what the cashier told the customer. If a price changed since it
--            was scanned, nothing is sold and the new prices come back.
-- Security definer, because nobody may write to these tables directly: it
-- checks who is asking itself.
-- ---------------------------------------------------------------------------
create function public.quick_sale(
  p_shop_id uuid,
  p_id uuid,
  p_lines jsonb,
  p_total bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.sales_documents;
  v_count int;
  v_halves boolean;
  v_total numeric;
  v_prices jsonb;
begin
  if not private.is_member(p_shop_id) then
    raise exception 'sale_not_found' using errcode = 'PT404';
  end if;
  -- The same rules as save_quotation.
  if p_id is null or p_total is null
    or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'sale_lines_invalid' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 200
    or exists (
      select 1
      from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
      where l.product_id is null or l.qty is null or l.qty = 'NaN' or l.qty <= 0
        or l.qty > 999999999 or l.qty <> round(l.qty, 3)
    )
    or (
      select count(*) <> count(distinct l.product_id)
      from jsonb_to_recordset(p_lines) as l (product_id uuid)
    ) then
    raise exception 'sale_lines_invalid' using errcode = '22023';
  end if;

  -- The same lock, in the same order, as lock_sale_products.
  perform 1
  from public.products
  where shop_id = p_shop_id and id in (
    select l.product_id from jsonb_to_recordset(p_lines) as l (product_id uuid)
  )
  order by id
  for no key update;

  -- Sent again after a lost answer: it's already sold. After the lock, so the
  -- same request twice at one moment waits here and finds it.
  select * into v_old from public.sales_documents where id = p_id;
  if found then
    -- Somebody else's looks like one that doesn't exist.
    if v_old.shop_id <> p_shop_id
      or v_old.created_by is distinct from auth.uid() then
      raise exception 'sale_not_found' using errcode = 'PT404';
    end if;
    if v_old.type = 'invoice' and v_old.source_id is null and not exists (
      select 1
      from jsonb_to_recordset(p_lines) as l (product_id uuid, qty numeric)
      full join (
        select product_id, qty from public.sales_lines where document_id = p_id
      ) o on o.product_id = l.product_id and o.qty = l.qty
      where l.product_id is null or o.product_id is null
    ) then
      return p_id;
    end if;
    raise exception 'sale_locked' using errcode = 'P0001';
  end if;

  select
    count(*),
    bool_or(p.unit in ('piece', 'box') and l.qty <> trunc(l.qty)),
    sum(round(l.qty * p.sale_price)),
    jsonb_agg(
      jsonb_build_object('productId', p.id, 'unitPrice', p.sale_price)
      order by l.position
    )
  into v_count, v_halves, v_total, v_prices
  from rows from (
    jsonb_to_recordset(p_lines) as (product_id uuid, qty numeric)
  ) with ordinality as l (product_id, qty, position)
  join public.products p
    on p.shop_id = p_shop_id and p.id = l.product_id and p.is_active;
  if v_count <> jsonb_array_length(p_lines) then
    raise exception 'sale_product_not_found' using errcode = 'P0001';
  end if;
  if v_halves then
    raise exception 'sale_whole_units_only' using errcode = 'P0001';
  end if;
  if v_total > 1000000000000 then
    raise exception 'sale_total_too_big' using errcode = 'P0001';
  end if;
  if v_total <> p_total then
    raise exception 'sale_price_changed' using
      errcode = 'P0001', detail = v_prices::text;
  end if;

  begin
    insert into public.sales_documents
      (id, shop_id, type, number, status, total, created_by)
    values (
      p_id, p_shop_id, 'invoice',
      private.next_sales_number(p_shop_id, 'invoice'), 'posted', v_total,
      auth.uid()
    );
  exception when unique_violation then
    -- Another sale took this id a moment ago.
    raise exception 'sale_locked' using errcode = 'P0001';
  end;
  insert into public.sales_lines
    (shop_id, document_id, position, product_id, name_ar, name_en, unit, qty,
     unit_price, line_total, unit_cost)
  select
    p_shop_id, p_id, l.position, p.id, p.name_ar, p.name_en, p.unit, l.qty,
    p.sale_price, round(l.qty * p.sale_price), coalesce(c.cost_price, 0)
  from rows from (
    jsonb_to_recordset(p_lines) as (product_id uuid, qty numeric)
  ) with ordinality as l (product_id, qty, position)
  join public.products p on p.shop_id = p_shop_id and p.id = l.product_id
  left join public.product_costs c on c.product_id = p.id;

  -- What confirmed orders hold isn't for sale (D3).
  perform private.check_sale_stock(p_id, true);
  perform private.deliver_invoice(p_id);
  return p_id;
end;
$$;
revoke execute on function public.quick_sale(uuid, uuid, jsonb, bigint) from public, anon;
grant execute on function public.quick_sale(uuid, uuid, jsonb, bigint) to authenticated;
