-- Helpers, triggers and row-level security.
-- Helper functions live in schema `private`, which is NOT exposed through the
-- Supabase API (only `public` is), so they can be used by policies but not
-- called directly from the browser.

create schema if not exists private;
grant usage on schema private to authenticated;

-- ───────────────────────── Helper functions ─────────────────────────

create or replace function private.my_email() returns text
language sql stable security definer set search_path = '' as $$
  select p.email from public.profiles p where p.id = auth.uid()
$$;

create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.id = auth.uid()
$$;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role = 'admin' from public.profiles p where p.id = auth.uid()), false)
$$;

create or replace function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role in ('ta', 'admin') from public.profiles p where p.id = auth.uid()), false)
$$;

create or replace function private.is_member(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members m
    join public.profiles p on p.email = m.email
    where m.group_id = gid and p.id = auth.uid()
  )
$$;

create or replace function private.is_group_ta(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.ta_assignments t
    join public.profiles p on p.email = t.ta_email
    where t.group_id = gid and p.id = auth.uid() and p.role in ('ta', 'admin')
  )
$$;

create or replace function private.can_see_group(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or private.is_group_ta(gid) or private.is_member(gid)
$$;

create or replace function private.can_grade_group(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or private.is_group_ta(gid)
$$;

-- Can the current user see this person (by email)? Self, admins, and anyone
-- sharing a group with them as member or TA.
create or replace function private.can_see_person(target text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin()
      or target = private.my_email()
      or exists (
        select 1 from (
          select group_id from public.group_members where email = target
          union
          select group_id from public.ta_assignments where ta_email = target
        ) g
        where private.is_member(g.group_id) or private.is_group_ta(g.group_id)
      )
$$;

create or replace function private.group_of_sheet(sid uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select group_id from public.score_sheets where id = sid
$$;

create or replace function private.sheet_is_draft(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select status = 'draft' from public.score_sheets where id = sid), false)
$$;

create or replace function private.window_open(wid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select now() < w.closes_at or w.reopened from public.availability_windows w where w.id = wid), false)
$$;

create or replace function private.group_of_window(wid uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select group_id from public.availability_windows where id = wid
$$;

grant execute on all functions in schema private to authenticated;

-- ───────────────────────── Audit trigger ─────────────────────────

create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
  gid uuid;
begin
  gid := case
    when tg_table_name = 'groups' then (rec ->> 'id')::uuid
    when rec ? 'group_id' then (rec ->> 'group_id')::uuid
    when tg_table_name = 'scores' then private.group_of_sheet((rec ->> 'sheet_id')::uuid)
    else null
  end;
  insert into public.audit_log (actor, action, entity, entity_id, group_id, before, after)
  values (
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(rec ->> 'id', rec ->> 'email', rec ->> 'group_id'),
    gid,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

create trigger audit_roster after insert or update or delete on public.roster
  for each row execute function private.audit();
create trigger audit_groups after insert or update or delete on public.groups
  for each row execute function private.audit();
create trigger audit_group_members after insert or update or delete on public.group_members
  for each row execute function private.audit();
create trigger audit_ta_assignments after insert or update or delete on public.ta_assignments
  for each row execute function private.audit();
create trigger audit_windows after insert or update or delete on public.availability_windows
  for each row execute function private.audit();
create trigger audit_meetings after insert or update or delete on public.meetings
  for each row execute function private.audit();
create trigger audit_score_sheets after insert or update or delete on public.score_sheets
  for each row execute function private.audit();
create trigger audit_rubric after insert or update or delete on public.rubric_items
  for each row execute function private.audit();
create trigger audit_submissions_delete after delete on public.submissions
  for each row execute function private.audit();
create trigger audit_settings after update on public.settings
  for each row execute function private.audit();
create trigger audit_profiles_role after update of role on public.profiles
  for each row when (old.role is distinct from new.role) execute function private.audit();
-- Scores: TA autosaves are not logged (too noisy); edits to a submitted sheet are (admin overrides).
create trigger audit_scores_upsert after insert or update on public.scores
  for each row when (not private.sheet_is_draft(new.sheet_id))
  execute function private.audit();
create trigger audit_scores_delete after delete on public.scores
  for each row when (not private.sheet_is_draft(old.sheet_id))
  execute function private.audit();

-- ───────────────────────── Roster allowlist on sign-up ─────────────────────────

create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.roster;
begin
  select * into r from public.roster where email = lower(new.email);
  if not found then
    raise exception 'NOT_ON_ROSTER: % is not on the ENGI 1006 roster', new.email
      using errcode = 'P0001';
  end if;
  insert into public.profiles (id, email, role, contact_email)
  values (new.id, r.email, r.role, r.email);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Keep profiles.role in step with roster.role.
create or replace function private.sync_role() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set role = new.role where email = new.email and role <> new.role;
  return new;
end $$;
create trigger roster_role_sync after update of role on public.roster
  for each row execute function private.sync_role();

-- Non-admins may only change preferred_name, contact_email, pronouns, profile_checked.
create or replace function private.guard_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not private.is_admin() then
    if new.id <> old.id or new.email <> old.email or new.role <> old.role or new.created_at <> old.created_at then
      raise exception 'Only admins can change role, email or id';
    end if;
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles
  for each row execute function private.guard_profile();

-- ───────────────────────── Data guards ─────────────────────────

-- Rubric is locked once any score exists, unless an admin unlocked it.
create or replace function private.guard_rubric() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.scores)
     and not (select rubric_unlocked from public.settings) then
    raise exception 'The rubric is locked because scores exist. An admin can unlock it on the Rubric page.';
  end if;
  return coalesce(new, old);
end $$;
create trigger rubric_guard before insert or update or delete on public.rubric_items
  for each row execute function private.guard_rubric();

-- Points between 0 and the item's max; student_email must match the item's section
-- and be a member of the sheet's group.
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
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
create trigger scores_guard before insert or update on public.scores
  for each row execute function private.guard_score();

-- Max 20 submissions per group.
create or replace function private.guard_submission() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.submissions where group_id = new.group_id) >= 20 then
    raise exception 'This group already has 20 files. Delete one before uploading another.';
  end if;
  new.uploaded_by := coalesce(auth.uid(), new.uploaded_by);
  new.created_at := now();
  return new;
end $$;
create trigger submissions_guard before insert on public.submissions
  for each row execute function private.guard_submission();

-- Availability slots must sit inside the window's dates/hours on the slot grid.
create or replace function private.guard_availability() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  w public.availability_windows;
  local_ts timestamp;
begin
  select * into w from public.availability_windows where id = new.window_id;
  local_ts := new.slot_start at time zone 'America/New_York';
  if local_ts::date < w.start_date or local_ts::date > w.end_date
     or local_ts::time < w.day_start or local_ts::time >= w.day_end
     or (extract(epoch from local_ts::time - w.day_start)::int % (w.slot_minutes * 60)) <> 0 then
    raise exception 'Slot % is outside the availability window', new.slot_start;
  end if;
  return new;
end $$;
create trigger availability_guard before insert or update on public.availability
  for each row execute function private.guard_availability();

-- Messages: authors may edit only within 10 minutes; content only.
create or replace function private.guard_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not private.is_admin() then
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
create trigger messages_guard before update on public.messages
  for each row execute function private.guard_message();

-- ───────────────────────── Grants ─────────────────────────
-- The browser uses the anon key; signed-in users run as `authenticated`.
-- `anon` gets nothing. RLS below decides rows.

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
-- audit_log is written only by triggers.
revoke insert, update, delete on public.audit_log from authenticated;

-- ───────────────────────── Row-level security ─────────────────────────

alter table public.roster enable row level security;
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.ta_assignments enable row level security;
alter table public.settings enable row level security;
alter table public.availability_windows enable row level security;
alter table public.availability enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_changes enable row level security;
alter table public.meeting_seen enable row level security;
alter table public.submissions enable row level security;
alter table public.rubric_items enable row level security;
alter table public.score_sheets enable row level security;
alter table public.scores enable row level security;
alter table public.sheet_comments enable row level security;
alter table public.messages enable row level security;
alter table public.message_reads enable row level security;
alter table public.audit_log enable row level security;

-- roster: admin; a user reads their own row; a TA reads rows of their groups' members
-- (legal name and UNI are visible to staff only).
create policy roster_select on public.roster for select to authenticated using (
  private.is_admin()
  or email = private.my_email()
  or exists (select 1 from public.group_members m where m.email = roster.email and private.is_group_ta(m.group_id))
);
create policy roster_write on public.roster for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (private.can_see_person(email));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid() or private.is_admin())
  with check (id = auth.uid() or private.is_admin());
create policy profiles_admin_delete on public.profiles for delete to authenticated
  using (private.is_admin());

-- groups, group_members, ta_assignments
create policy groups_select on public.groups for select to authenticated using (private.can_see_group(id));
create policy groups_write on public.groups for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy group_members_select on public.group_members for select to authenticated using (private.can_see_group(group_id));
create policy group_members_write on public.group_members for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy ta_assignments_select on public.ta_assignments for select to authenticated using (private.can_see_group(group_id));
create policy ta_assignments_write on public.ta_assignments for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- settings: everyone signed in reads; admin writes
create policy settings_select on public.settings for select to authenticated using (true);
create policy settings_update on public.settings for update to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- availability_windows: TAs reopen through set_window_reopened()
create policy windows_select on public.availability_windows for select to authenticated using (private.can_see_group(group_id));
create policy windows_write on public.availability_windows for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- availability: own rows, only while the window is open; staff of the group anytime
create policy availability_select on public.availability for select to authenticated
  using (private.can_see_group(private.group_of_window(window_id)));
create policy availability_insert on public.availability for insert to authenticated with check (
  (user_id = auth.uid() and private.can_see_group(private.group_of_window(window_id))
     and (private.window_open(window_id) or private.can_grade_group(private.group_of_window(window_id))))
  or private.is_admin()
);
create policy availability_delete on public.availability for delete to authenticated using (
  (user_id = auth.uid()
     and (private.window_open(window_id) or private.can_grade_group(private.group_of_window(window_id))))
  or private.is_admin()
);

-- meetings: read for the group; writes only through set_meeting_time / set_meeting_locked
create policy meetings_select on public.meetings for select to authenticated using (private.can_see_group(group_id));
create policy meeting_changes_select on public.meeting_changes for select to authenticated using (
  private.can_see_group((select m.group_id from public.meetings m where m.id = meeting_id))
);
create policy meeting_seen_own on public.meeting_seen for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- submissions
create policy submissions_select on public.submissions for select to authenticated using (private.can_see_group(group_id));
create policy submissions_insert on public.submissions for insert to authenticated
  with check (private.is_member(group_id) or private.is_admin());
create policy submissions_delete on public.submissions for delete to authenticated using (
  private.is_admin() or (uploaded_by = auth.uid() and created_at > now() - interval '1 hour')
);

-- rubric_items: staff read; admin write
create policy rubric_select on public.rubric_items for select to authenticated using (private.is_staff());
create policy rubric_write on public.rubric_items for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- score_sheets / scores / sheet_comments: TA of group or admin. No student policy at all.
create policy sheets_select on public.score_sheets for select to authenticated using (private.can_grade_group(group_id));
create policy sheets_insert on public.score_sheets for insert to authenticated
  with check (private.can_grade_group(group_id) and (status = 'draft' or private.is_admin()));
create policy sheets_update on public.score_sheets for update to authenticated
  using (private.is_admin() or (private.is_group_ta(group_id) and status = 'draft'))
  with check (private.can_grade_group(group_id));
create policy sheets_delete on public.score_sheets for delete to authenticated using (private.is_admin());

create policy scores_select on public.scores for select to authenticated
  using (private.can_grade_group(private.group_of_sheet(sheet_id)));
create policy scores_write on public.scores for all to authenticated
  using (private.is_admin() or (private.is_group_ta(private.group_of_sheet(sheet_id)) and private.sheet_is_draft(sheet_id)))
  with check (private.is_admin() or (private.is_group_ta(private.group_of_sheet(sheet_id)) and private.sheet_is_draft(sheet_id)));

create policy comments_select on public.sheet_comments for select to authenticated
  using (private.can_grade_group(private.group_of_sheet(sheet_id)));
create policy comments_write on public.sheet_comments for all to authenticated
  using (private.is_admin() or (private.is_group_ta(private.group_of_sheet(sheet_id)) and private.sheet_is_draft(sheet_id)))
  with check (private.is_admin() or (private.is_group_ta(private.group_of_sheet(sheet_id)) and private.sheet_is_draft(sheet_id)));

-- messages
create policy messages_select on public.messages for select to authenticated using (private.can_see_group(group_id));
create policy messages_insert on public.messages for insert to authenticated
  with check (author = auth.uid() and private.can_see_group(group_id));
create policy messages_update on public.messages for update to authenticated
  using (author = auth.uid() or private.is_admin()) with check (author = auth.uid() or private.is_admin());
create policy messages_delete on public.messages for delete to authenticated using (private.is_admin());
create policy message_reads_own on public.message_reads for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and private.can_see_group(group_id));

-- audit_log: admin read only
create policy audit_select on public.audit_log for select to authenticated using (private.is_admin());
