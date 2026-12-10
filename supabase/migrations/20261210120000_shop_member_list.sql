-- T-ACC-14: the members list on the Staff page.
--
-- Names and emails live in auth.users, which users can't read, hence
-- security definer. It answers ONLY the shop's owners (PRD 01 Roles:
-- staff.manage); anyone else gets an empty list. Changing a role and
-- removing a member need nothing new: the shop_members update/delete
-- policies (owner only) and the keep_one_owner trigger already exist
-- (20261130180817_add_roles.sql).
create function public.shop_member_list(p_shop_id uuid)
returns table (
  id uuid,
  full_name text,
  email text,
  role text,
  joined_at timestamptz,
  is_me boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    m.id,
    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    u.email::text,
    m.role,
    m.created_at,
    m.user_id = (select auth.uid())
  from public.shop_members m
  join auth.users u on u.id = m.user_id
  where m.shop_id = p_shop_id
    and private.has_role(p_shop_id, '{owner}')
  order by m.created_at, m.id;
$$;

revoke execute on function public.shop_member_list(uuid) from public, anon;
grant execute on function public.shop_member_list(uuid) to authenticated;
