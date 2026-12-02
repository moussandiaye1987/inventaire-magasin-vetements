-- Photos des articles : lecture publique (pour la future boutique), écriture réservée au responsable.
insert into storage.buckets (id, name, public)
values ('product-photos', 'product-photos', true)
on conflict (id) do nothing;

create policy "photos_manager_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-photos' and public.is_manager()
              and (storage.foldername(name))[1] = public.current_store_id()::text);
create policy "photos_manager_update" on storage.objects for update to authenticated
  using (bucket_id = 'product-photos' and public.is_manager()
         and (storage.foldername(name))[1] = public.current_store_id()::text);
create policy "photos_manager_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'product-photos' and public.is_manager()
         and (storage.foldername(name))[1] = public.current_store_id()::text);
