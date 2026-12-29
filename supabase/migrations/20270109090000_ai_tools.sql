-- T-AI-3: the assistant's read-only tools (PRD 07, ADR 0003 rules 1-3).
--
-- Each tool is one function here, called by the Telegram webhook with the
-- secret key. It gets the TELEGRAM USER, never a shop: private.ai_act_as
-- finds that person's active link (T-AI-2), checks they're still the shop's
-- owner, and from then on the transaction acts as them (the same JWT claims
-- a logged-in request has). So the REP-1 report functions do their own
-- checks (member, role, D4) exactly as on the dashboard: a second wall.
--
-- Read only, twice over:
-- - every function is STABLE, and PostgREST runs a STABLE function in a
--   READ ONLY transaction (checked: a write anywhere inside, even in a
--   volatile function it calls, is refused with 25006);
-- - they only select, or call report functions that only select.
-- The tools use the secret key (no user session to give RLS), so the walls
-- are: secret key only, the shop from the link alone, the report functions'
-- own checks as the owner, and the read-only transaction (ADR 0003 rule 2
-- says "select rights only"; this is how it is met here).

-- ---------------------------------------------------------------------------
-- private.ai_act_as(telegram user) -> the shop. Raises ai_not_linked when the
-- person has no active link or is no longer the shop's owner.
create function private.ai_act_as(p_telegram_user_id bigint)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop uuid;
  v_user uuid;
begin
  select l.shop_id, l.user_id into v_shop, v_user
  from public.telegram_links l
  join public.shop_members m
    on m.shop_id = l.shop_id and m.user_id = l.user_id and m.role = 'owner'
  where l.telegram_user_id = p_telegram_user_id and l.revoked_at is null;
  if v_shop is null then
    raise exception 'ai_not_linked' using errcode = 'P0001';
  end if;
  -- auth.uid() reads these: until the end of this transaction, it's them.
  perform set_config('request.jwt.claim.sub', v_user::text, true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  return v_shop;
end;
$$;

revoke execute on function private.ai_act_as(bigint) from public;

-- ---------------------------------------------------------------------------
-- ai_shop: what the tools (and later the prompt) need to word an answer.
create function public.ai_shop(p_telegram_user_id bigint)
returns table (name text, currency text, timezone text, today date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_act_as(p_telegram_user_id);
begin
  return query
    select s.name, s.currency, s.timezone, (now() at time zone s.timezone)::date
    from public.shops s
    where s.id = v_shop and private.is_member(v_shop);
end;
$$;

create function public.ai_sales_summary(
  p_telegram_user_id bigint,
  p_from date,
  p_to date,
  p_group_by text
)
returns table (
  key text, label text, label_ar text, sales bigint, cost bigint,
  profit bigint, margin_pct numeric, invoices bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_act_as(p_telegram_user_id);
begin
  return query select * from public.report_sales_summary(v_shop, p_from, p_to, p_group_by);
end;
$$;

create function public.ai_top_products(
  p_telegram_user_id bigint,
  p_from date,
  p_to date,
  p_sort text,
  p_limit int
)
returns table (
  product_id uuid, name_ar text, name_en text, qty numeric, sales bigint, profit bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_act_as(p_telegram_user_id);
begin
  return query select * from public.report_top_products(v_shop, p_from, p_to, p_sort, p_limit);
end;
$$;

create function public.ai_receivables(p_telegram_user_id bigint, p_limit int)
returns table (
  contact_id uuid, name text, balance bigint, oldest_unpaid_days int,
  total_balance bigint, debtors bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_act_as(p_telegram_user_id);
begin
  return query select * from public.report_receivables(v_shop, p_limit);
end;
$$;

create function public.ai_low_stock(p_telegram_user_id bigint)
returns table (
  product_id uuid, name_ar text, name_en text, unit text,
  on_hand numeric, min_stock numeric, since timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_act_as(p_telegram_user_id);
begin
  return query select * from public.open_stock_alerts(v_shop);
end;
$$;

-- find_product: no REP-1 function looks a product up, so this one does it
-- the products page's way (search_text, T-INV-9: names, SKU, barcode),
-- filtered by the linked shop and checking membership itself.
create function public.ai_find_product(
  p_telegram_user_id bigint,
  p_query text,
  p_limit int
)
returns table (
  product_id uuid, name_ar text, name_en text, sku text, barcode text,
  unit text, sale_price bigint, min_stock numeric, on_hand numeric,
  is_active boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_act_as(p_telegram_user_id);
  v_pattern text;
begin
  if p_query is null or length(btrim(p_query)) not between 1 and 60 then
    raise exception 'ai_query_invalid' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit not between 1 and 11 then
    raise exception 'ai_limit_invalid' using errcode = 'P0001';
  end if;
  if not private.is_member(v_shop) then
    return;
  end if;
  -- The words are searched as typed: % and _ are not wildcards.
  v_pattern := public.normalize_search(btrim(p_query));
  -- Only a tatweel or a harakah: nothing left to look for (not "everything").
  if v_pattern = '' then
    return;
  end if;
  v_pattern := '%' || replace(replace(replace(
    v_pattern, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
    select p.id, p.name_ar, p.name_en, p.sku, p.barcode, p.unit,
           p.sale_price, p.min_stock,
           coalesce((select sum(m.qty) from public.stock_movements m
                     where m.shop_id = v_shop and m.product_id = p.id), 0),
           p.is_active
    from public.products p
    where p.shop_id = v_shop and p.search_text ilike v_pattern
    order by p.is_active desc, coalesce(p.name_en, p.name_ar), p.id
    limit p_limit;
end;
$$;

-- The secret key (the webhook) only: a logged-in user has the dashboard,
-- and a visitor could otherwise ask about any Telegram user.
revoke execute on function
  public.ai_shop(bigint),
  public.ai_sales_summary(bigint, date, date, text),
  public.ai_top_products(bigint, date, date, text, int),
  public.ai_receivables(bigint, int),
  public.ai_low_stock(bigint),
  public.ai_find_product(bigint, text, int)
from public, anon, authenticated;
grant execute on function
  public.ai_shop(bigint),
  public.ai_sales_summary(bigint, date, date, text),
  public.ai_top_products(bigint, date, date, text, int),
  public.ai_receivables(bigint, int),
  public.ai_low_stock(bigint),
  public.ai_find_product(bigint, text, int)
to service_role;
