-- T-INV-8: hide cost price from cashiers.
--
-- RLS hides rows, not columns, so a cashier could read products.cost_price
-- through the API. The cost moves to its own table that only an owner or
-- manager of the shop can read or write (same rule as products.manage).
-- Money is whole piastres (CLAUDE.md rule 4).

create table public.product_costs (
  product_id uuid primary key,
  shop_id uuid not null references public.shops (id) on delete cascade,
  cost_price bigint not null default 0 check (cost_price >= 0),
  created_at timestamptz not null default now(),
  -- The cost row belongs to a product of the SAME shop.
  foreign key (shop_id, product_id)
    references public.products (shop_id, id) on delete cascade
);

-- Move every existing cost over: one row per product, nothing lost.
insert into public.product_costs (product_id, shop_id, cost_price)
select id, shop_id, cost_price from public.products;

-- From now on every new product gets a cost row (0 until the app sets it),
-- so a product never lacks one. Runs as the function owner: the person
-- adding the product may not be allowed to insert into product_costs.
create function private.add_product_cost_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.product_costs (product_id, shop_id)
  values (new.id, new.shop_id)
  on conflict do nothing;
  return new;
end;
$$;

create trigger products_add_cost_row
  after insert on public.products
  for each row execute function private.add_product_cost_row();

alter table public.products drop column cost_price;

-- ---------------------------------------------------------------------------
-- RLS: owner and manager of the shop only. Nobody deletes (the row goes
-- when its product or shop is deleted, by cascade).
-- ---------------------------------------------------------------------------
alter table public.product_costs enable row level security;
revoke all on public.product_costs from anon;
revoke truncate, references, trigger, delete
  on public.product_costs from authenticated;
revoke insert, update on public.product_costs from authenticated;
grant insert (product_id, shop_id, cost_price)
  on public.product_costs to authenticated;
grant update (cost_price) on public.product_costs to authenticated;

create policy product_costs_select_by_manager on public.product_costs
  for select to authenticated
  using (private.has_role(shop_id, '{owner,manager}'));

create policy product_costs_insert_by_manager on public.product_costs
  for insert to authenticated
  with check (private.has_role(shop_id, '{owner,manager}'));

create policy product_costs_update_by_manager on public.product_costs
  for update to authenticated
  using (private.has_role(shop_id, '{owner,manager}'))
  with check (private.has_role(shop_id, '{owner,manager}'));
