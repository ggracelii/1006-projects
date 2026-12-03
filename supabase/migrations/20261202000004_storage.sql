-- Private bucket for submissions. Paths: '<group_id>/<uuid>-<filename>'.
-- Files are served only through short-lived signed URLs created by the app.

insert into storage.buckets (id, name, public, file_size_limit)
values ('submissions', 'submissions', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = 10485760;

create or replace function private.storage_group(object_name text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return split_part(object_name, '/', 1)::uuid;
exception when others then
  return null;
end $$;
grant execute on function private.storage_group(text) to authenticated;

create policy submissions_read on storage.objects for select to authenticated using (
  bucket_id = 'submissions' and private.can_see_group(private.storage_group(name))
);

create policy submissions_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'submissions'
  and (private.is_member(private.storage_group(name)) or private.is_admin())
  and lower(name) ~ '\.(ipynb|py|zip|pdf|md|csv)$'
);

create policy submissions_remove on storage.objects for delete to authenticated using (
  bucket_id = 'submissions'
  and (
    private.is_admin()
    or (owner_id = auth.uid()::text and created_at > now() - interval '1 hour')
  )
);
