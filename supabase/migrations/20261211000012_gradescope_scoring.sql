-- Gradescope-style scoring.
--  * Each rubric item (question) lists its scoring levels; the TA clicks one, which sets `points`.
--  * A per-score point adjustment (e.g. +0.5 for "between two levels"); points + adjustment stays within 0..max.
--  * A sheet can mark students as no-shows (their code-review scores become 0 and lock) and the whole
--    review as incomplete (demo not finished in time; scores are kept, the sheet is flagged).

alter table public.rubric_items
  add column levels jsonb not null default '[]'::jsonb
    check (jsonb_typeof(levels) = 'array');
comment on column public.rubric_items.levels is
  'Scoring levels, highest first: [{"points": 5, "description": "..."}]. Empty = free entry.';

alter table public.scores
  add column adjustment numeric not null default 0;

alter table public.score_sheets
  add column incomplete boolean not null default false,
  add column no_shows text[] not null default '{}';

-- Same checks as before, plus: adjusted total within 0..max, and a no-show student's scores stay 0.
create or replace function private.guard_score() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  item public.rubric_items;
  gid uuid;
  sheet public.score_sheets;
begin
  select * into item from public.rubric_items where id = new.rubric_item_id;
  if new.points is not null and (new.points < 0 or new.points > item.max_points) then
    raise exception 'Points for "%" must be between 0 and %', item.title, item.max_points;
  end if;
  if new.adjustment <> 0 and new.points is null then
    raise exception 'Pick a score for "%" before adjusting it', item.title;
  end if;
  if coalesce(new.points, 0) + new.adjustment < 0 or coalesce(new.points, 0) + new.adjustment > item.max_points then
    raise exception 'With the adjustment, "%" must stay between 0 and %', item.title, item.max_points;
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
    select * into sheet from public.score_sheets where id = new.sheet_id;
    if new.student_email = any (sheet.no_shows)
       and (coalesce(new.points, -1) <> 0 or new.adjustment <> 0) then
      raise exception 'This student is marked as a no-show; their scores stay 0';
    end if;
  end if;
  new.updated_by := private.uid();
  new.updated_at := now();
  return new;
end $$;

-- Keep scores in step with the no-show list, however it changes: newly marked students get 0 on every
-- code-review item; unmarked students go back to blank.
create or replace function private.sync_no_shows() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  added text[] := array(select unnest(new.no_shows) except select unnest(old.no_shows));
  removed text[] := array(select unnest(old.no_shows) except select unnest(new.no_shows));
begin
  if cardinality(added) > 0 then
    insert into public.scores (sheet_id, rubric_item_id, student_email, points, adjustment)
    select new.id, r.id, e, 0, 0
    from public.rubric_items r cross join unnest(added) as e
    where r.section = 'code_review'
    on conflict (sheet_id, rubric_item_id, student_email) do update set points = 0, adjustment = 0;
  end if;
  if cardinality(removed) > 0 then
    update public.scores set points = null, adjustment = 0
    where sheet_id = new.id and student_email = any (removed);
  end if;
  return new;
end $$;
create trigger score_sheets_no_shows after update of no_shows on public.score_sheets
  for each row when (old.no_shows is distinct from new.no_shows)
  execute function private.sync_no_shows();

-- Only students of the group can be no-shows.
create or replace function private.guard_sheet() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from unnest(new.no_shows) as e
    where not exists (select 1 from public.group_members m where m.group_id = new.group_id and m.email = e)
  ) then
    raise exception 'No-shows must be students in this group';
  end if;
  return new;
end $$;
create trigger score_sheets_guard before insert or update of no_shows on public.score_sheets
  for each row execute function private.guard_sheet();

-- The group's TA (while the sheet is a draft) or an admin. Creates the sheet if needed.
create or replace function public.set_no_show(gid uuid, student text, value boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.score_sheets;
begin
  if not (private.is_admin() or private.is_group_ta(gid)) then raise exception 'Not allowed'; end if;
  insert into public.score_sheets (group_id) values (gid) on conflict (group_id) do nothing;
  select * into s from public.score_sheets where group_id = gid for update;
  if s.status <> 'draft' and not private.is_admin() then
    raise exception 'This score sheet is submitted. Ask a head TA to reopen it.';
  end if;
  update public.score_sheets
  set no_shows = case when value then array(select distinct unnest(no_shows || lower(student)))
                      else array_remove(no_shows, lower(student)) end
  where id = s.id;
end $$;

create or replace function public.set_sheet_incomplete(gid uuid, value boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.score_sheets;
begin
  if not (private.is_admin() or private.is_group_ta(gid)) then raise exception 'Not allowed'; end if;
  insert into public.score_sheets (group_id) values (gid) on conflict (group_id) do nothing;
  select * into s from public.score_sheets where group_id = gid for update;
  if s.status <> 'draft' and not private.is_admin() then
    raise exception 'This score sheet is submitted. Ask a head TA to reopen it.';
  end if;
  update public.score_sheets set incomplete = value where id = s.id;
end $$;

revoke execute on function public.set_no_show(uuid, text, boolean), public.set_sheet_incomplete(uuid, boolean) from public, anon;
grant execute on function public.set_no_show(uuid, text, boolean), public.set_sheet_incomplete(uuid, boolean) to authenticated;

-- Dashboard totals include point adjustments (same function as migration 03, sums changed).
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
    (select sum(sc.points + sc.adjustment) from public.scores sc join public.rubric_items ri on ri.id = sc.rubric_item_id
       where sc.sheet_id = sh.id and ri.section = 'written_code'),
    (select sum(sc.points + sc.adjustment) from public.scores sc join public.rubric_items ri on ri.id = sc.rubric_item_id
       where sc.sheet_id = sh.id and ri.section = 'code_review')
  from public.groups g
  left join public.availability_windows w on w.group_id = g.id
  left join public.meetings mt on mt.group_id = g.id
  left join public.score_sheets sh on sh.group_id = g.id
  where private.can_grade_group(g.id)
  order by g.name
$$;
