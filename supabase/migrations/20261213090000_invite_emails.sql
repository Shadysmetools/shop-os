-- T-ACC-16: a real invite email, and at most 20 invites a day per shop.

-- ---------------------------------------------------------------------------
-- invite_email(token): what the invite email says. "{invited_by} invited
-- you to {shop_name} as {role}". Whoever holds the link may call it, logged
-- in or not: an old email link (the login part lasts an hour, the invite 7
-- days) means you aren't logged in, and you can ask for a fresh link.
--
-- Supabase's email templates can only read the person's ACCOUNT
-- ({{ .Data }}), so if the invitee already has an account the details are
-- also written on it (invite_shop, invite_by, invite_role_en/ar). A
-- brand-new invitee gets them when the account is made (the app passes
-- them to signInWithOtp). The characters < > & " ' are removed: a shop name
-- must not be able to put HTML into an email.
-- ---------------------------------------------------------------------------
-- One invite link mustn't be able to use up the project's email quota:
-- at most one email a minute per invite, and 5 in all (then: a new invite).
-- Only invite_email() changes these (owners can't update invites).
alter table public.invites
  add column email_sent_at timestamptz,
  add column email_count integer not null default 0;

create function private.email_safe(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(translate(coalesce(p_text, ''), '<>&"''', ''));
$$;

create function public.invite_email(p_token text)
returns table (email text, shop_name text, role text, invited_by text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_sent_at timestamptz;
  v_count integer;
  v_email text;
  v_shop text;
  v_role text;
  v_by text;
begin
  select
    i.id,
    i.email_sent_at,
    i.email_count,
    i.email,
    private.email_safe(s.name),
    i.role,
    private.email_safe(
      coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), u.email)
    )
  into v_id, v_sent_at, v_count, v_email, v_shop, v_role, v_by
  from public.invites i
  join public.shops s on s.id = i.shop_id
  join auth.users u on u.id = i.invited_by
  where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and i.accepted_at is null
    and i.expires_at > now()
  for update of i;

  if not found then
    return;
  end if;
  if v_sent_at > now() - interval '1 minute' then
    raise exception 'Too soon: one invite email a minute' using errcode = 'P0001';
  end if;
  if v_count >= 5 then
    raise exception 'Too many emails for this invite' using errcode = 'P0001';
  end if;
  update public.invites
  set email_sent_at = now(), email_count = email_count + 1
  where id = v_id;

  update auth.users
  set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
    || jsonb_build_object(
      'invite_shop', v_shop,
      'invite_by', v_by,
      'invite_role_en', case v_role when 'manager' then 'Manager' else 'Cashier' end,
      'invite_role_ar', case v_role when 'manager' then 'مدير المحل' else 'كاشير' end
    )
  where lower(auth.users.email) = v_email;

  return query select v_email, v_shop, v_role, v_by;
end;
$$;

revoke execute on function public.invite_email(text) from public;
grant execute on function public.invite_email(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 20 invites a day per shop. Every invite sent is written in a log; a
-- cancelled invite was still sent, so it still counts. A resend is a new
-- invite, so it counts too. Only this trigger touches the log.
-- ---------------------------------------------------------------------------
create table private.invite_sends (
  shop_id uuid not null references public.shops (id) on delete cascade,
  sent_at timestamptz not null default now()
);
create index invite_sends_shop_sent_idx on private.invite_sends (shop_id, sent_at);
alter table private.invite_sends enable row level security;

create function private.limit_daily_invites()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One invite at a time per shop, so two at once can't both be the 20th.
  perform pg_advisory_xact_lock(hashtextextended(new.shop_id::text, 16));
  delete from private.invite_sends where sent_at < now() - interval '1 day';
  if (
    select count(*) from private.invite_sends
    where shop_id = new.shop_id and sent_at > now() - interval '1 day'
  ) >= 20 then
    raise exception 'Daily invite limit reached (20 a day)'
      using errcode = 'P0001';
  end if;
  insert into private.invite_sends (shop_id) values (new.shop_id);
  return new;
end;
$$;

create trigger invites_daily_limit
  before insert on public.invites
  for each row execute function private.limit_daily_invites();
