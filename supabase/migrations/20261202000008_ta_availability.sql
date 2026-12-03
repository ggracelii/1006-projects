-- TAs set their own availability once (Profile page); it counts as "TA free" in every
-- group they TA. Staff only: students can't read it.
create table if not exists public.ta_availability (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  slot_start timestamptz not null,
  primary key (user_id, slot_start)
);
alter table public.ta_availability enable row level security;

drop policy if exists ta_availability_select on public.ta_availability;
create policy ta_availability_select on public.ta_availability for select to authenticated
  using (private.is_staff());
-- Writes only through save_ta_availability().

create or replace function public.save_ta_availability(slots timestamptz[]) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.is_staff() then raise exception 'Only TAs and admins have their own availability'; end if;
  delete from public.ta_availability where user_id = private.uid();
  insert into public.ta_availability (user_id, slot_start)
    select distinct private.uid(), s from unnest(coalesce(slots, '{}')) as s;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on table public.ta_availability from anon;
grant select on table public.ta_availability to authenticated;
revoke execute on function public.save_ta_availability(timestamptz[]) from public, anon;
grant execute on function public.save_ta_availability(timestamptz[]) to authenticated;
