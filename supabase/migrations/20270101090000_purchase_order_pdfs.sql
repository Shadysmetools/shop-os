-- T-PUR-1: the purchase order PDFs that are shared with suppliers. "Share on
-- WhatsApp" saves the PDF at <shop_id>/<purchase_order_id>.pdf and sends a
-- signed link that stops working after 7 days. The bucket is private, like
-- invoice-pdfs: without that link nobody outside the shop can read a file.
-- Only the shop's owner and managers: the PDF shows cost prices (T-INV-8).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'purchase-order-pdfs', 'purchase-order-pdfs', false, 5242880,
  array['application/pdf']
);

-- May I see the purchase order this file is about? Not security definer: the
-- select goes through the RLS of purchase_orders (owner and manager), so the
-- rule lives in one place. invoice_id_from_path only reads
-- "<uuid>/<uuid>.pdf": it works for any document id.
create function private.sees_purchase_order_of_path(p_name text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.purchase_orders o
    where o.id = private.invoice_id_from_path(p_name)
      and o.shop_id = private.shop_id_from_path(p_name)
  );
$$;

revoke execute on function private.sees_purchase_order_of_path(text) from public;
grant execute on function private.sees_purchase_order_of_path(text) to authenticated;

create policy purchase_order_pdfs_select_with_order on storage.objects
  for select to authenticated
  using (
    bucket_id = 'purchase-order-pdfs'
    and private.sees_purchase_order_of_path(name)
  );

create policy purchase_order_pdfs_insert_with_order on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'purchase-order-pdfs'
    and private.sees_purchase_order_of_path(name)
  );

-- Sharing again (after an edit) replaces the file.
create policy purchase_order_pdfs_update_with_order on storage.objects
  for update to authenticated
  using (
    bucket_id = 'purchase-order-pdfs'
    and private.sees_purchase_order_of_path(name)
  )
  with check (
    bucket_id = 'purchase-order-pdfs'
    and private.sees_purchase_order_of_path(name)
  );
