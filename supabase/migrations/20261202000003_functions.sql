-- RPC functions called from the app (exposed via supabase.rpc()).
-- Security-definer functions check permissions themselves, explicitly.

-- ───────────────────────── People in a group ─────────────────────────
-- Members and TAs of a group with display names. Legal name and UNI only for staff.
create or replace function public.group_people(gid uuid)
returns table (
  email text, kind text, display_name text, contact_email text, pronouns text,
  signed_in boolean, uni text, legal_name text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  staff boolean := private.can_grade_group(gid);
begin
  if not private.can_see_group(gid) then
    raise exception 'Not allowed';
  end if;
  return query
    select r.email, x.kind,
           coalesce(nullif(trim(p.preferred_name), ''), r.legal_name),
           coalesce(p.contact_email, r.email),
           p.pronouns,
           p.id is not null,
           case when staff then r.uni end,
           case when staff then r.legal_name end
    from (
      select m.email, 'student'::text as kind from public.group_members m where m.group_id = gid
      union all
      select t.ta_email, 'ta' from public.ta_assignments t where t.group_id = gid
    ) x
    join public.roster r on r.email = x.email
    left join public.profiles p on p.email = r.email
    order by x.kind, 3;
end $$;

-- ───────────────────────── Group overview for staff ─────────────────────────
-- One row per group the caller grades (admins: all). Powers "My groups" and the admin dashboard.
create or replace function public.staff_group_overview()
returns table (
  group_id uuid, name text, project_title text,
  members jsonb, tas jsonb,
  member_count int, filled_count int,
  window_closes_at timestamptz, window_reopened boolean,
  meeting_starts timestamptz, meeting_ends timestamptz, meeting_locked boolean, meeting_location text,
  submission_count int, last_submission_at timestamptz,
  sheet_status text, written_total numeric, review_total numeric
)
language sql stable security definer set search_path = '' as $$
  select g.id, g.name, g.project_title,
    coalesce((select jsonb_agg(jsonb_build_object(
        'email', r.email,
        'name', coalesce(nullif(trim(p.preferred_name), ''), r.legal_name),
        'uni', r.uni) order by r.legal_name)
      from public.group_members m join public.roster r on r.email = m.email
      left join public.profiles p on p.email = r.email
      where m.group_id = g.id), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object(
        'email', r.email,
        'name', coalesce(nullif(trim(p.preferred_name), ''), r.legal_name)))
      from public.ta_assignments t join public.roster r on r.email = t.ta_email
      left join public.profiles p on p.email = r.email
      where t.group_id = g.id), '[]'::jsonb),
    (select count(*)::int from public.group_members m where m.group_id = g.id),
    (select count(distinct a.user_id)::int from public.availability a
       join public.profiles p on p.id = a.user_id
       join public.group_members m on m.email = p.email and m.group_id = g.id
       where a.window_id = w.id),
    w.closes_at, w.reopened,
    mt.starts_at, mt.ends_at, mt.locked, mt.location,
    (select count(*)::int from public.submissions s where s.group_id = g.id),
    (select max(s.created_at) from public.submissions s where s.group_id = g.id),
    coalesce(sh.status, 'not_started'),
    (select sum(sc.points) from public.scores sc join public.rubric_items ri on ri.id = sc.rubric_item_id
       where sc.sheet_id = sh.id and ri.section = 'written_code'),
    (select sum(sc.points) from public.scores sc join public.rubric_items ri on ri.id = sc.rubric_item_id
       where sc.sheet_id = sh.id and ri.section = 'code_review')
  from public.groups g
  left join public.availability_windows w on w.group_id = g.id
  left join public.meetings mt on mt.group_id = g.id
  left join public.score_sheets sh on sh.group_id = g.id
  where private.can_grade_group(g.id)
  order by g.name
$$;

-- ───────────────────────── Availability ─────────────────────────
-- Replace the caller's slots for a window in one transaction. Runs as the caller,
-- so RLS (window open / staff) applies to every row.
create or replace function public.save_availability(wid uuid, slots timestamptz[])
returns int
language plpgsql security invoker set search_path = '' as $$
declare
  n int;
begin
  delete from public.availability where window_id = wid and user_id = auth.uid();
  insert into public.availability (window_id, user_id, slot_start)
    select wid, auth.uid(), s from unnest(slots) as s
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.set_window_reopened(gid uuid, value boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_grade_group(gid) then
    raise exception 'Only the group''s TA or an admin can reopen availability';
  end if;
  update public.availability_windows set reopened = value where group_id = gid;
  if not found then raise exception 'This group has no availability window'; end if;
end $$;

-- Admin: create or update windows for many groups at once (null = all groups).
create or replace function public.upsert_windows(
  group_ids uuid[], p_start_date date, p_end_date date, p_day_start time, p_day_end time,
  p_slot_minutes int, p_meeting_minutes int, p_default_location text, p_closes_at timestamptz
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  insert into public.availability_windows
    (group_id, start_date, end_date, day_start, day_end, slot_minutes, meeting_minutes, default_location, closes_at)
  select g.id, p_start_date, p_end_date, p_day_start, p_day_end, p_slot_minutes, p_meeting_minutes,
         coalesce(nullif(trim(p_default_location), ''), 'CS@CU SLC in Schermerhorn'), p_closes_at
  from public.groups g
  where group_ids is null or g.id = any (group_ids)
  on conflict (group_id) do update set
    start_date = excluded.start_date, end_date = excluded.end_date,
    day_start = excluded.day_start, day_end = excluded.day_end,
    slot_minutes = excluded.slot_minutes, meeting_minutes = excluded.meeting_minutes,
    default_location = excluded.default_location, closes_at = excluded.closes_at;
  get diagnostics n = row_count;
  return n;
end $$;

-- ───────────────────────── Meetings ─────────────────────────
-- The only way to set or change a meeting time.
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
    values (gid, p_starts, p_ends, trim(p_location), true, 1, auth.uid())
    returning * into m;
    return m;
  end if;

  if (m.starts_at, m.ends_at) is distinct from (p_starts, p_ends) then
    if coalesce(trim(p_reason), '') = '' then
      raise exception 'Write a short reason for changing the time';
    end if;
    insert into public.meeting_changes (meeting_id, version, old_starts, old_ends, new_starts, new_ends, reason, changed_by)
    values (m.id, m.version + 1, m.starts_at, m.ends_at, p_starts, p_ends, trim(p_reason), auth.uid());
    update public.meetings set starts_at = p_starts, ends_at = p_ends, location = trim(p_location),
      version = version + 1, updated_by = auth.uid(), updated_at = now()
    where id = m.id returning * into m;
  elsif m.location <> trim(p_location) then
    update public.meetings set location = trim(p_location),
      version = version + 1, updated_by = auth.uid(), updated_at = now()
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
  update public.meetings set locked = value, updated_by = auth.uid(), updated_at = now() where group_id = gid;
  if not found then raise exception 'No meeting is set for this group yet'; end if;
end $$;

-- ───────────────────────── Grading ─────────────────────────
create or replace function public.submit_score_sheet(gid uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_grade_group(gid) then raise exception 'Not allowed'; end if;
  update public.score_sheets set status = 'submitted', submitted_at = now(), submitted_by = auth.uid()
  where group_id = gid and status = 'draft';
  if not found then raise exception 'There is no draft score sheet for this group'; end if;
end $$;

create or replace function public.reopen_score_sheet(gid uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Only an admin can reopen a submitted score sheet'; end if;
  update public.score_sheets set status = 'draft', submitted_at = null, submitted_by = null where group_id = gid;
end $$;

-- ───────────────────────── Messages ─────────────────────────
create or replace function public.my_unread()
returns table (group_id uuid, unread int)
language sql stable security invoker set search_path = '' as $$
  select m.group_id, count(*)::int
  from public.messages m
  left join public.message_reads r on r.group_id = m.group_id and r.user_id = auth.uid()
  where m.author <> auth.uid() and m.created_at > coalesce(r.last_read_at, '-infinity')
  group by m.group_id
$$;

-- ───────────────────────── Roster import ─────────────────────────
-- people: [{uni, email, legal_name, role}]
-- groups: [{group_name, member_emails: [..], ta_email, project_title}]
-- Upserts by email / group name. Never deletes. Membership of a listed group is
-- replaced by the listed members (students listed elsewhere are moved).
create or replace function public.import_roster(people jsonb, groups jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p jsonb; g jsonb; gid uuid; e text;
  n_people int := 0; n_groups int := 0;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;

  for p in select * from jsonb_array_elements(coalesce(people, '[]'::jsonb)) loop
    insert into public.roster (email, uni, legal_name, role)
    values (lower(trim(p ->> 'email')), lower(trim(p ->> 'uni')), trim(p ->> 'legal_name'), lower(trim(p ->> 'role')))
    on conflict (email) do update set uni = excluded.uni, legal_name = excluded.legal_name, role = excluded.role;
    n_people := n_people + 1;
  end loop;

  for g in select * from jsonb_array_elements(coalesce(groups, '[]'::jsonb)) loop
    insert into public.groups (name, project_title)
    values (trim(g ->> 'group_name'), nullif(trim(g ->> 'project_title'), ''))
    on conflict (name) do update set project_title = coalesce(excluded.project_title, public.groups.project_title)
    returning id into gid;

    for e in select lower(trim(x)) from jsonb_array_elements_text(g -> 'member_emails') x loop
      delete from public.group_members where email = e and group_id <> gid;
      insert into public.group_members (group_id, email) values (gid, e) on conflict do nothing;
    end loop;
    delete from public.group_members gm where gm.group_id = gid
      and gm.email not in (select lower(trim(x)) from jsonb_array_elements_text(g -> 'member_emails') x);

    if coalesce(trim(g ->> 'ta_email'), '') <> '' then
      delete from public.ta_assignments where group_id = gid and ta_email <> lower(trim(g ->> 'ta_email'));
      insert into public.ta_assignments (group_id, ta_email) values (gid, lower(trim(g ->> 'ta_email')))
      on conflict do nothing;
    end if;
    n_groups := n_groups + 1;
  end loop;

  return jsonb_build_object('people', n_people, 'groups', n_groups);
end $$;

-- ───────────────────────── Admin tools ─────────────────────────
create or replace function public.log_view_as(target_email text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  insert into public.audit_log (actor, action, entity, entity_id)
  values (auth.uid(), 'view_as', 'profiles', lower(target_email));
end $$;

-- End of semester. Deletes submissions rows, availability, messages and scores.
-- Storage files are removed by the app (Storage API) before calling this.
create or replace function public.delete_student_data(confirm text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  counts jsonb;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if confirm <> 'DELETE STUDENT DATA' then raise exception 'Confirmation text does not match'; end if;
  counts := jsonb_build_object(
    'submissions', (select count(*) from public.submissions),
    'availability', (select count(*) from public.availability),
    'messages', (select count(*) from public.messages),
    'scores', (select count(*) from public.scores),
    'score_sheets', (select count(*) from public.score_sheets)
  );
  delete from public.submissions where true;
  delete from public.availability where true;
  delete from public.message_reads where true;
  delete from public.messages where true;
  delete from public.sheet_comments where true;
  delete from public.scores where true;
  delete from public.score_sheets where true;
  insert into public.audit_log (actor, action, entity, after)
  values (auth.uid(), 'delete_student_data', 'all', counts);
  return counts;
end $$;

-- Only signed-in users may call any of these.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
