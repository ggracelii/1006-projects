-- "Confirmation email sent" for a group's meeting, shared by its TA(s) and admins.
-- It counts only for the meeting version it was ticked on, so changing the time or place clears it.
alter table public.meetings
  add column confirmation_sent_version int,
  add column confirmation_sent_at timestamptz,
  add column confirmation_sent_by uuid references public.profiles (id) on delete set null;

create or replace function public.set_confirmation_sent(gid uuid, value boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_grade_group(gid) then
    raise exception 'Only the group''s TA or an admin can mark the confirmation email';
  end if;
  update public.meetings
  set confirmation_sent_version = case when value then version end,
      confirmation_sent_at = case when value then now() end,
      confirmation_sent_by = case when value then private.uid() end
  where group_id = gid;
  if not found then raise exception 'This group has no meeting time yet'; end if;
end $$;
revoke execute on function public.set_confirmation_sent(uuid, boolean) from public, anon;
grant execute on function public.set_confirmation_sent(uuid, boolean) to authenticated;
