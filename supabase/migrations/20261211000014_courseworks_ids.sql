-- Courseworks (Canvas) identifiers per student, so "Export for Courseworks" can write the same student
-- columns Canvas exports (Student, ID, SIS User ID, SIS Login ID, Root Account, Section). Loaded from a
-- Courseworks Gradebook export. Admins only: students and TAs never read it.
create table public.courseworks_ids (
  uni          text primary key check (uni = lower(trim(uni)) and uni <> ''),  -- = Canvas "SIS Login ID"
  student      text not null default '',                                       -- Canvas "Student" (Last, First)
  canvas_id    text not null default '',                                       -- Canvas "ID"
  sis_user_id  text not null default '',
  root_account text not null default '',
  section      text not null default '',
  updated_at   timestamptz not null default now()
);
alter table public.courseworks_ids enable row level security;
create policy courseworks_ids_admin on public.courseworks_ids for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
revoke all on public.courseworks_ids from anon;
grant select, insert, update, delete on public.courseworks_ids to authenticated;
