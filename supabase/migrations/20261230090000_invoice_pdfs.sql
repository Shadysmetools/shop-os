-- T-SAL-7: the invoice PDFs that are shared with customers. "Share on
-- WhatsApp" saves the PDF at <shop_id>/<invoice_id>.pdf and sends a signed
-- link that stops working after 7 days. The bucket is private: without that
-- link nobody outside the shop can read a file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'invoice-pdfs', 'invoice-pdfs', false, 5242880, array['application/pdf']
);

-- "<shop_id>/<invoice_id>.pdf" -> the invoice's id. Any other path -> null,
-- which no policy accepts.
create function private.invoice_id_from_path(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$'
    then substring(p_name from 38 for 36)::uuid
  end;
$$;

revoke execute on function private.invoice_id_from_path(text) from public;
grant execute on function private.invoice_id_from_path(text) to authenticated;

-- May I see the invoice this file is about? Not security definer: the select
-- goes through the RLS of sales_documents, so a cashier gets only their own
-- (D4), and the rule lives in one place.
create function private.sees_invoice_of_path(p_name text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.sales_documents d
    where d.id = private.invoice_id_from_path(p_name)
      and d.shop_id = private.shop_id_from_path(p_name)
      and d.type = 'invoice'
  );
$$;

revoke execute on function private.sees_invoice_of_path(text) from public;
grant execute on function private.sees_invoice_of_path(text) to authenticated;

create policy invoice_pdfs_select_with_invoice on storage.objects
  for select to authenticated
  using (bucket_id = 'invoice-pdfs' and private.sees_invoice_of_path(name));

create policy invoice_pdfs_insert_with_invoice on storage.objects
  for insert to authenticated
  with check (bucket_id = 'invoice-pdfs' and private.sees_invoice_of_path(name));

-- Sharing again (after a payment or a return) replaces the file.
create policy invoice_pdfs_update_with_invoice on storage.objects
  for update to authenticated
  using (bucket_id = 'invoice-pdfs' and private.sees_invoice_of_path(name))
  with check (bucket_id = 'invoice-pdfs' and private.sees_invoice_of_path(name));
