-- The group's TA or an admin can delete a meeting time (back to "no meeting set").
-- Its change history and banner state go with it (on delete cascade); the audit trigger logs the delete.
create or replace function public.delete_meeting(gid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_grade_group(gid) then
    raise exception 'Only the group''s TA or an admin can delete the meeting time';
  end if;
  delete from public.meetings where group_id = gid;
end $$;
revoke execute on function public.delete_meeting(uuid) from public, anon;
grant execute on function public.delete_meeting(uuid) to authenticated;

-- The group's TA or an admin can open or close one group's availability from its scheduling page.
-- Open: students can edit past the fill-by deadline. Close: stops edits now (deadline pulled in to now if later).
create or replace function public.set_window_open(gid uuid, value boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_grade_group(gid) then
    raise exception 'Only the group''s TA or an admin can open or close availability';
  end if;
  update public.availability_windows
  set reopened = value, closes_at = case when value then closes_at else least(closes_at, now()) end
  where group_id = gid;
  if not found then raise exception 'This group has no availability window'; end if;
end $$;
revoke execute on function public.set_window_open(uuid, boolean) from public, anon;
grant execute on function public.set_window_open(uuid, boolean) to authenticated;

-- Fill-by deadline moved to Thu Dec 10, 11:59 PM Eastern for every group (as applied live Dec 3, 2026).
update public.availability_windows set closes_at = '2026-12-10 23:59 America/New_York';
