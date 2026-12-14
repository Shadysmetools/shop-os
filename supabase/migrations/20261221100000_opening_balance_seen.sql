-- T-CON-4: an old page can't undo someone else's fix of an opening balance.
--
-- set_contact_opening_balance now also gets p_seen: the opening balance the
-- person saw on their page (null = never set). If it's another one by now,
-- it refuses and they must look again. Checked here, after the lock, so two
-- people at the same moment can't slip through. The rest is as it was
-- (20261221090000_create_contact_ledger.sql); no screen used it yet.
drop function public.set_contact_opening_balance(uuid, uuid, bigint);

create function public.set_contact_opening_balance(
  p_shop_id uuid,
  p_contact_id uuid,
  p_amount bigint,
  p_seen bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_opening bigint; -- null = never set
begin
  if p_amount is null
    or p_amount not between -1000000000000 and 1000000000000 then
    raise exception 'contact_amount_invalid' using errcode = '22023';
  end if;
  -- Another shop looks exactly like a contact that doesn't exist.
  if not private.is_member(p_shop_id) then
    raise exception 'contact_not_found' using errcode = 'PT404';
  end if;
  if not private.has_role(p_shop_id, '{owner,manager}') then
    raise exception 'contact_manager_only' using errcode = '42501';
  end if;

  -- Lock the contact: two people doing this at once go one after the other,
  -- so the second sees the first one's line.
  perform 1 from public.contacts
  where shop_id = p_shop_id and id = p_contact_id
  for no key update;
  if not found then
    raise exception 'contact_not_found' using errcode = 'PT404';
  end if;

  select sum(amount) into v_opening
  from public.contact_ledger
  where shop_id = p_shop_id and contact_id = p_contact_id
    and entry_type = 'opening';

  -- Already what they want (a double tap): nothing to add.
  if p_amount = coalesce(v_opening, 0) then
    return;
  end if;
  if v_opening is distinct from p_seen then
    raise exception 'contact_opening_changed' using errcode = 'P0001';
  end if;
  insert into public.contact_ledger
    (shop_id, contact_id, amount, entry_type, created_by)
  values (
    p_shop_id, p_contact_id, p_amount - coalesce(v_opening, 0), 'opening',
    auth.uid()
  );
end;
$$;

revoke execute on function public.set_contact_opening_balance(uuid, uuid, bigint, bigint) from public, anon;
grant execute on function public.set_contact_opening_balance(uuid, uuid, bigint, bigint) to authenticated;
