-- T-ACC-13: stop a sign-up "pre-account takeover".
--
-- Signing up again with an email whose account isn't confirmed yet returns
-- the SAME account, keeping the password chosen by whoever signed up first.
-- When the app sees that the password typed now is different (checked by
-- Supabase Auth, src/lib/signup-guard.ts), it calls this function to blank
-- the old password. The person chooses their own after typing the code.
--
-- Why not the Auth admin API: changing the password there also cancels the
-- code that was just emailed, and Supabase won't send another for 60 s.
-- A blank password is what Supabase itself leaves when an unconfirmed
-- account is confirmed by an emailed one-time code: no password log-in
-- works until a new one is set.
--
-- Only accounts that are NOT confirmed are touched. Only the server's secret
-- key (service_role) may call it: a visitor could otherwise use it to learn
-- which emails have an unconfirmed account.

create function public.wipe_unconfirmed_password(p_user_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with wiped as (
    update auth.users
    set encrypted_password = '',
        updated_at = now()
    where id = p_user_id
      and email_confirmed_at is null
    returning 1
  )
  select exists (select 1 from wiped);
$$;

revoke all on function public.wipe_unconfirmed_password(uuid)
  from public, anon, authenticated;
grant execute on function public.wipe_unconfirmed_password(uuid)
  to service_role;

-- After a sign-up is confirmed, the app asks with the person's OWN session:
-- do I have a password at all? (It may have been wiped above by a later
-- sign-up.) If not, they choose one. Each user can only ask about
-- themselves; visitors get nothing.
create function public.my_password_is_set()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where id = (select auth.uid())
      and coalesce(encrypted_password, '') <> ''
  );
$$;

revoke all on function public.my_password_is_set()
  from public, anon, authenticated;
grant execute on function public.my_password_is_set() to authenticated;
