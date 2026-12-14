-- T-CON-5: notes on a contact (PRD 03, CON-5): "Pays on Thursdays".
-- Everyone in the shop reads and adds. You delete your own note; an owner or
-- manager deletes any. Nobody edits one: delete it and write it again, so a
-- note always says what that person wrote at that time.
create table public.contact_notes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  contact_id uuid not null,
  -- The order they were added, when created_at is the same.
  seq bigint generated always as identity,
  body text not null
    check (body = btrim(body) and char_length(body) between 1 and 300),
  -- Who wrote it. The name is a copy: it stays if the account is deleted.
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  -- Only a contact of its own shop.
  foreign key (shop_id, contact_id)
    references public.contacts (shop_id, id) on delete cascade
);

-- One contact's notes, newest first.
create index contact_notes_shop_contact_created_idx
  on public.contact_notes (shop_id, contact_id, created_at desc, seq desc);

-- Fills created_by_name from the account (shared with both ledgers).
comment on function private.stock_movement_name() is
  'Shared by stock_movements, contact_ledger and contact_notes: use only created_by and created_by_name here.';
create trigger contact_notes_name
  before insert on public.contact_notes
  for each row execute function private.stock_movement_name();

-- ---------------------------------------------------------------------------
-- RLS. A user sends only the shop, the contact and the text: who and when are
-- filled in here, so they can't be faked. No update at all. created_by_name
-- can't be read directly: a cashier may only see first names (below).
-- A NEW column here needs its own grant.
-- ---------------------------------------------------------------------------
alter table public.contact_notes enable row level security;
revoke all on public.contact_notes from anon, authenticated;
grant select (id, shop_id, contact_id, body, created_by, created_at)
  on public.contact_notes to authenticated;
grant insert (shop_id, contact_id, body) on public.contact_notes to authenticated;
grant delete on public.contact_notes to authenticated;

create policy contact_notes_select_if_member on public.contact_notes
  for select to authenticated
  using (private.is_member(shop_id));

create policy contact_notes_insert_if_member on public.contact_notes
  for insert to authenticated
  with check (private.is_member(shop_id) and created_by = (select auth.uid()));

create policy contact_notes_delete_own_or_manager on public.contact_notes
  for delete to authenticated
  using (
    private.has_role(shop_id, '{owner,manager}')
    or (private.is_member(shop_id) and created_by = (select auth.uid()))
  );

-- ---------------------------------------------------------------------------
-- contact_notes_list: a contact's notes, newest first, with who wrote each.
-- Names as in contact_statement: a cashier gets first names and no email.
-- ---------------------------------------------------------------------------
create function public.contact_notes_list(
  p_shop_id uuid,
  p_contact_id uuid,
  p_limit int default 50
)
returns table (
  id uuid,
  body text,
  created_at timestamptz,
  mine boolean,        -- the person asking wrote it
  user_name text,      -- cashier: first name only
  user_email text,     -- null for a cashier, and once the account is deleted
  user_deleted boolean -- the account is gone (the name is the copy)
)
language sql
stable
-- Runs as its owner, to read the names and emails. So it checks the
-- membership itself.
security definer
set search_path = ''
as $$
  select
    n.id, n.body, n.created_at,
    n.created_by is not distinct from auth.uid(),
    case
      when me.manages then n.created_by_name
      -- First word, splitting on ANY space, as in contact_statement.
      else nullif(
        (regexp_split_to_array(
          btrim(regexp_replace(
            n.created_by_name,
            '[[:space:]' || chr(160) || chr(8203) || chr(12288) || ']+',
            ' ',
            'g'
          )),
          ' '
        ))[1],
        ''
      )
    end,
    case when me.manages then u.email::text end,
    n.created_by is null and n.created_by_name is not null
  from public.contact_notes n
  cross join (
    select private.has_role(p_shop_id, '{owner,manager}') as manages
  ) me
  left join auth.users u on u.id = n.created_by
  where (select private.is_member(p_shop_id))
    and n.shop_id = p_shop_id
    and n.contact_id = p_contact_id
  order by n.created_at desc, n.seq desc
  -- The app shows at most 500, and asks for one more to know if there are more.
  limit least(greatest(coalesce(p_limit, 50), 1), 501);
$$;

-- Logged-in users only (Supabase grants new functions to everyone).
revoke execute on function public.contact_notes_list(uuid, uuid, int) from public, anon;
grant execute on function public.contact_notes_list(uuid, uuid, int) to authenticated;
