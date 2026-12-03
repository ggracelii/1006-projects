-- 20-minute code reviews: allow 10- and 20-minute slots (a meeting must be a whole number of slots).
alter table public.availability_windows drop constraint availability_windows_slot_minutes_check;
alter table public.availability_windows add constraint availability_windows_slot_minutes_check
  check (slot_minutes in (10, 15, 20, 30, 60));

-- Reviews run Dec 12–23 in 20-minute meetings on a 20-minute grid (as applied live Dec 3, 2026).
-- Safe on the live data: no student availability or meetings existed yet.
update public.availability_windows
set start_date = '2026-12-12', end_date = '2026-12-23', slot_minutes = 20, meeting_minutes = 20;
