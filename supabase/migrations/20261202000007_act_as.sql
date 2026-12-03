-- Admin "View as" now acts as the person: while an admin has an unexpired row in
-- private.acting_as, private.uid() returns that person's id instead of auth.uid().
-- Every policy, RPC and trigger below uses private.uid(), so the admin can do exactly
-- what that student or TA can do (and nothing more: is_admin() is false meanwhile).
-- Rows written meanwhile belong to that person. The audit log keeps the real admin
-- (auth.uid()) as actor, so anything done this way is traceable.
-- Storage keeps auth.uid(): Storage stamps owner_id with the real signed-in user.

create table if not exists private.acting_as (
  admin_id   uuid primary key references public.profiles (id) on delete cascade,
  target_id  uuid not null references public.profiles (id) on delete cascade,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours'
);
revoke all on table private.acting_as from public, anon, authenticated;
alter table private.acting_as enable row level security;  -- no policies: only the security-definer functions below touch it

create or replace function private.uid() returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select a.target_id from private.acting_as a
       join public.profiles p on p.id = a.admin_id and p.role = 'admin'
     where a.admin_id = auth.uid() and a.expires_at > now()),
    auth.uid())
$$;
grant execute on function private.uid() to authenticated;

create or replace function public.start_acting_as(target_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Admins only';
  end if;
  select * into t from public.profiles p where p.email = lower(trim(target_email));
  if not found then
    raise exception 'This person has not signed in yet, so there is no account to act as';
  end if;
  if t.role = 'admin' then raise exception 'You can''t act as another admin'; end if;
  insert into private.acting_as (admin_id, target_id) values (auth.uid(), t.id)
  on conflict (admin_id) do update
    set target_id = excluded.target_id, started_at = now(), expires_at = now() + interval '2 hours';
  insert into public.audit_log (actor, action, entity, entity_id) values (auth.uid(), 'act_as_start', 'profiles', t.email);
end $$;

create or replace function public.stop_acting_as() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.acting_as where admin_id = auth.uid();
  if found then
    insert into public.audit_log (actor, action, entity) values (auth.uid(), 'act_as_stop', 'profiles');
  end if;
end $$;

-- Who is signed in, and whom they are acting as (null when not).
create or replace function public.whoami() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'self', (select to_jsonb(p) from public.profiles p where p.id = auth.uid()),
    'acting_as', (select to_jsonb(p) from public.profiles p where p.id = private.uid() and p.id <> auth.uid())
  )
$$;

revoke execute on function public.start_acting_as(text), public.stop_acting_as(), public.whoami() from public, anon;
grant execute on function public.start_acting_as(text), public.stop_acting_as(), public.whoami() to authenticated;

-- ── Everything that used auth.uid(), now private.uid() (generated from migrations 02 and 03) ──

create or replace function private.my_email() returns text
language sql stable security definer set search_path = '' as $$
  select p.email from public.profiles p where p.id = private.uid()
$$;

create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.id = private.uid()
$$;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role = 'admin' from public.profiles p where p.id = private.uid()), false)
$$;

create or replace function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role in ('ta', 'admin') from public.profiles p where p.id = private.uid()), false)
$$;

create or replace function private.is_member(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members m
    join public.profiles p on p.email = m.email
    where m.group_id = gid and p.id = private.uid()
  )
$$;

create or replace function private.is_group_ta(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.ta_assignments t
    join public.profiles p on p.email = t.ta_email
    where t.group_id = gid and p.id = private.uid() and p.role in ('ta', 'admin')
  )
$$;

create or replace function private.guard_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.uid() is not null and not private.is_admin() then
    if new.id <> old.id or new.email <> old.email or new.role <> old.role or new.created_at <> old.created_at then
      raise exception 'Only admins can change role, email or id';
    end if;
  end if;
  return new;
end $$;

create or replace function private.guard_score() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  item public.rubric_items;
  gid uuid;
begin
  select * into item from public.rubric_items where id = new.rubric_item_id;
  if new.points is not null and (new.points < 0 or new.points > item.max_points) then
    raise exception 'Points for "%" must be between 0 and %', item.title, item.max_points;
  end if;
  if item.section = 'written_code' and new.student_email is not null then
    raise exception 'Written-code items are scored per group, not per student';
  end if;
  if item.section = 'code_review' then
    gid := private.group_of_sheet(new.sheet_id);
    if new.student_email is null
       or not exists (select 1 from public.group_members where group_id = gid and email = new.student_email) then
      raise exception 'Code-review items need a student from this group';
    end if;
  end if;
  new.updated_by := private.uid();
  new.updated_at := now();
  return new;
end $$;

create or replace function private.guard_submission() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.submissions where group_id = new.group_id) >= 20 then
    raise exception 'This group already has 20 files. Delete one before uploading another.';
  end if;
  new.uploaded_by := coalesce(private.uid(), new.uploaded_by);
  new.created_at := now();
  return new;
end $$;

create or replace function private.guard_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.uid() is not null and not private.is_admin() then
    if old.created_at < now() - interval '10 minutes' then
      raise exception 'Messages can only be edited for 10 minutes';
    end if;
    if new.author <> old.author or new.group_id <> old.group_id or new.created_at <> old.created_at then
      raise exception 'Only the message text can change';
    end if;
  end if;
  new.edited_at := now();
  return new;
end $$;

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = private.uid() or private.is_admin())
  with check (id = private.uid() or private.is_admin());

drop policy if exists availability_insert on public.availability;
create policy availability_insert on public.availability for insert to authenticated with check (
  (user_id = private.uid() and private.can_see_group(private.group_of_window(window_id))
     and (private.window_open(window_id) or private.can_grade_group(private.group_of_window(window_id))))
  or private.is_admin()
);

drop policy if exists availability_delete on public.availability;
create policy availability_delete on public.availability for delete to authenticated using (
  (user_id = private.uid()
     and (private.window_open(window_id) or private.can_grade_group(private.group_of_window(window_id))))
  or private.is_admin()
);

drop policy if exists meeting_seen_own on public.meeting_seen;
create policy meeting_seen_own on public.meeting_seen for all to authenticated
  using (user_id = private.uid()) with check (user_id = private.uid());

drop policy if exists submissions_delete on public.submissions;
create policy submissions_delete on public.submissions for delete to authenticated using (
  private.is_admin() or (uploaded_by = private.uid() and created_at > now() - interval '1 hour')
);

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (author = private.uid() and private.can_see_group(group_id));

drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages for update to authenticated
  using (author = private.uid() or private.is_admin()) with check (author = private.uid() or private.is_admin());

drop policy if exists message_reads_own on public.message_reads;
create policy message_reads_own on public.message_reads for all to authenticated
  using (user_id = private.uid()) with check (user_id = private.uid() and private.can_see_group(group_id));

create or replace function public.save_availability(wid uuid, slots timestamptz[])
returns int
language plpgsql security invoker set search_path = '' as $$
declare
  n int;
begin
  delete from public.availability where window_id = wid and user_id = private.uid();
  insert into public.availability (window_id, user_id, slot_start)
    select wid, private.uid(), s from unnest(slots) as s
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.set_meeting_time(
  gid uuid, p_starts timestamptz, p_ends timestamptz, p_location text, p_reason text default null
) returns public.meetings
language plpgsql security definer set search_path = '' as $$
declare
  m public.meetings;
begin
  if not private.can_grade_group(gid) then
    raise exception 'Only the group''s TA or an admin can set the meeting time';
  end if;
  if p_ends <= p_starts then raise exception 'The meeting must end after it starts'; end if;
  if coalesce(trim(p_location), '') = '' then raise exception 'Location is required'; end if;

  select * into m from public.meetings where group_id = gid for update;
  if not found then
    insert into public.meetings (group_id, starts_at, ends_at, location, locked, version, updated_by)
    values (gid, p_starts, p_ends, trim(p_location), true, 1, private.uid())
    returning * into m;
    return m;
  end if;

  if (m.starts_at, m.ends_at) is distinct from (p_starts, p_ends) then
    if coalesce(trim(p_reason), '') = '' then
      raise exception 'Write a short reason for changing the time';
    end if;
    insert into public.meeting_changes (meeting_id, version, old_starts, old_ends, new_starts, new_ends, reason, changed_by)
    values (m.id, m.version + 1, m.starts_at, m.ends_at, p_starts, p_ends, trim(p_reason), private.uid());
    update public.meetings set starts_at = p_starts, ends_at = p_ends, location = trim(p_location),
      version = version + 1, updated_by = private.uid(), updated_at = now()
    where id = m.id returning * into m;
  elsif m.location <> trim(p_location) then
    update public.meetings set location = trim(p_location),
      version = version + 1, updated_by = private.uid(), updated_at = now()
    where id = m.id returning * into m;
  end if;
  return m;
end $$;

create or replace function public.set_meeting_locked(gid uuid, value boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_grade_group(gid) then
    raise exception 'Only the group''s TA or an admin can lock or unlock the meeting';
  end if;
  update public.meetings set locked = value, updated_by = private.uid(), updated_at = now() where group_id = gid;
  if not found then raise exception 'No meeting is set for this group yet'; end if;
end $$;

create or replace function public.submit_score_sheet(gid uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_grade_group(gid) then raise exception 'Not allowed'; end if;
  update public.score_sheets set status = 'submitted', submitted_at = now(), submitted_by = private.uid()
  where group_id = gid and status = 'draft';
  if not found then raise exception 'There is no draft score sheet for this group'; end if;
end $$;

create or replace function public.my_unread()
returns table (group_id uuid, unread int)
language sql stable security invoker set search_path = '' as $$
  select m.group_id, count(*)::int
  from public.messages m
  left join public.message_reads r on r.group_id = m.group_id and r.user_id = private.uid()
  where m.author <> private.uid() and m.created_at > coalesce(r.last_read_at, '-infinity')
  group by m.group_id
$$;
