-- T-UX-3 (#112): who made each stock change, in the history.
--
-- 1. The name is COPIED onto the stock line when it is written
--    (created_by_name), so it still shows after the account is deleted
--    (created_by becomes null then). A trigger fills it from the account:
--    no caller (adjust_stock, the CSV import, later sales) can set it.
-- 2. stock_history decides who sees what (decided by Shady 2026-12-08):
--    a cashier gets first names only and never an email; owners and
--    managers get the full name and the email.
-- 3. Users can read stock_movements directly through the API (RLS: their
--    shop). The full name must not leak that way to a cashier, so
--    created_by_name is left out of what they may select: only
--    stock_history (security definer) reads it.

alter table public.stock_movements add column created_by_name text;

-- Existing lines, once. This only adds the name: qty, type and everything
-- else about each movement stay exactly as they were (rule 5 is about
-- never changing a movement). Lines of already-deleted users stay null.
update public.stock_movements m
set created_by_name = nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '')
from auth.users u
where u.id = m.created_by;

create function private.stock_movement_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Always from the account, whatever the insert said.
  new.created_by_name := (
    select nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '')
    from auth.users u
    where u.id = new.created_by
  );
  return new;
end;
$$;

create trigger stock_movements_name
  before insert on public.stock_movements
  for each row execute function private.stock_movement_name();

-- Every column except created_by_name (see 3 above).
-- WARNING for later migrations: with column grants, a NEW column on
-- stock_movements is unreadable by logged-in users until you add
--   grant select (new_column) on public.stock_movements to authenticated;
-- and `select=*` on this table is refused. The app reads it only through
-- database functions, so name the columns you need.
revoke select on public.stock_movements from authenticated;
grant select (
  id, shop_id, product_id, qty, type, reason, note, ref_type, ref_id,
  created_by, created_at
) on public.stock_movements to authenticated;

-- One more column (user_deleted), so the function is replaced. The old
-- columns stay the same, so the code already running keeps working.
drop function public.stock_history(uuid, int);

create function public.stock_history(p_product_id uuid, p_limit int default 50)
returns table (
  id uuid,
  type text,
  reason text,
  note text,
  qty numeric,
  created_at timestamptz,
  user_name text,      -- cashier: first name only
  user_email text,     -- null for a cashier, and once the account is deleted
  user_deleted boolean -- the account is gone (the name is the copy)
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    m.id, m.type, m.reason, m.note, m.qty, m.created_at,
    case
      when private.has_role(m.shop_id, '{owner,manager}') then m.created_by_name
      -- First word, splitting on ANY space: ordinary, tab, no-break
      -- (chr 160), zero-width (8203), ideographic (12288). A name typed
      -- with an unusual space must not reach a cashier whole.
      else nullif(
        (regexp_split_to_array(
          btrim(regexp_replace(
            m.created_by_name,
            '[[:space:]' || chr(160) || chr(8203) || chr(12288) || ']+',
            ' ',
            'g'
          )),
          ' '
        ))[1],
        ''
      )
    end,
    case
      when private.has_role(m.shop_id, '{owner,manager}') then u.email::text
    end,
    -- Deleted = there WAS a person (the copied name) whose account is gone.
    -- A line with no person at all (a system line) is not "deleted".
    m.created_by is null and m.created_by_name is not null
  from public.stock_movements m
  left join auth.users u on u.id = m.created_by
  where m.shop_id = (select shop_id from public.products where id = p_product_id)
    and m.product_id = p_product_id
    and private.is_member(m.shop_id)
  order by m.created_at desc, m.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

revoke execute on function public.stock_history(uuid, int) from public, anon;
grant execute on function public.stock_history(uuid, int) to authenticated;
