-- TAs can set availability windows (dates, hours, fill-by deadline) for their own groups.
-- Admins: group_ids null = every group. TAs: null = all groups they TA; any id they don't TA is refused.
create or replace function public.upsert_windows(
  group_ids uuid[], p_start_date date, p_end_date date, p_day_start time, p_day_end time,
  p_slot_minutes int, p_meeting_minutes int, p_default_location text, p_closes_at timestamptz
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  admin boolean := private.is_admin();
  targets uuid[];
  n int;
begin
  if not admin and private.my_role() is distinct from 'ta' then
    raise exception 'Only TAs and admins can set availability windows';
  end if;

  if group_ids is null then
    select coalesce(array_agg(g.id), '{}') into targets
    from public.groups g where admin or private.is_group_ta(g.id);
  else
    if not admin and exists (select 1 from unnest(group_ids) gid where not private.is_group_ta(gid)) then
      raise exception 'You can only set windows for your own groups';
    end if;
    targets := group_ids;
  end if;

  insert into public.availability_windows
    (group_id, start_date, end_date, day_start, day_end, slot_minutes, meeting_minutes, default_location, closes_at)
  select g.id, p_start_date, p_end_date, p_day_start, p_day_end, p_slot_minutes, p_meeting_minutes,
         coalesce(nullif(trim(p_default_location), ''), 'CS@CU SLC in Schermerhorn'), p_closes_at
  from public.groups g
  where g.id = any (targets)
  on conflict (group_id) do update set
    start_date = excluded.start_date, end_date = excluded.end_date,
    day_start = excluded.day_start, day_end = excluded.day_end,
    slot_minutes = excluded.slot_minutes, meeting_minutes = excluded.meeting_minutes,
    default_location = excluded.default_location, closes_at = excluded.closes_at;
  get diagnostics n = row_count;
  return n;
end $$;
