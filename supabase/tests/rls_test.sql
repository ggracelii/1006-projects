-- RLS and permission tests. Run against a scratch database that has
-- tests/stubs.sql + all migrations + seed.sql applied (see scripts/test-db.sh).
-- Every check is an assertion; the script stops at the first failure.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

create schema test;
grant usage on schema test to authenticated, anon;

-- Act as a signed-in user (by email) for the following statements.
create function test.login(who text) returns void language plpgsql as $t$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select id from public.profiles where email = who), 'role', 'authenticated')::text, false);
end $t$;

-- Run SQL as the current role and require that it fails with a message matching pattern.
create function test.fails(stmt text, pattern text default '%') returns void language plpgsql as $t$
begin
  begin
    execute stmt;
  exception when others then
    if sqlerrm like pattern then return; end if;
    raise exception 'Expected error like "%" from [%], got: %', pattern, stmt, sqlerrm;
  end;
  raise exception 'Expected [%] to fail, but it succeeded', stmt;
end $t$;

-- Run a write and return how many rows it touched (RLS hides rows instead of erroring).
create function test.rows(stmt text) returns int language plpgsql as $t$
declare n int;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $t$;
grant execute on all functions in schema test to authenticated, anon;

create function test.gid(n int) returns uuid language sql stable security definer as $$
  select id from public.groups where name = format('Group %s', lpad(n::text, 3, '0'))
$$;
grant execute on function test.gid(int) to authenticated;

-- ── Sign-ups ──
insert into auth.users (email) values
  ('st001@columbia.edu'), ('st002@columbia.edu'), ('st004@columbia.edu'),
  ('ST007@Barnard.edu'),   -- mixed case: must be lowercased
  ('ta01@columbia.edu'), ('ta02@columbia.edu'), ('head1@columbia.edu');

do $t$ begin
  assert (select count(*) from public.profiles) = 7, 'profiles created for roster sign-ups';
  assert exists (select 1 from public.profiles where email = 'st007@barnard.edu'), 'email lowercased';
  assert (select role from public.profiles where email = 'head1@columbia.edu') = 'admin', 'role copied';
end $t$;
select test.fails($$insert into auth.users (email) values ('someone@gmail.com')$$, 'NOT_ON_ROSTER%');
select test.fails($$insert into auth.users (email) values ('nobody@columbia.edu')$$, 'NOT_ON_ROSTER%');
\echo ok  sign-up allowlist

-- ── Student st001 (Group 001, TA ta01) ──
select test.login('st001@columbia.edu');
set role authenticated;
do $t$ begin
  assert (select count(*) from public.groups) = 1, 'student sees exactly one group';
  assert (select name from public.groups) = 'Group 001', 'student sees own group';
  assert (select count(*) from public.group_members) = 3, 'student sees own group members';
  assert (select count(*) from public.ta_assignments) = 1, 'student sees own TA assignment';
  assert (select count(*) from public.roster) = 1, 'student sees only own roster row';
  assert (select count(*) from public.profiles) = 3, 'student sees self, group-mate, TA profiles';
  assert not exists (select 1 from public.profiles where email in ('st004@columbia.edu', 'ta02@columbia.edu', 'head1@columbia.edu')),
    'student cannot see other groups, other TAs, admins';
  assert (select count(*) from public.availability_windows) = 1, 'student sees own window';
  assert (select count(*) from public.rubric_items) = 0, 'student cannot read rubric';
  assert (select count(*) from public.score_sheets) = 0, 'student cannot read score sheets';
  assert (select count(*) from public.scores) = 0, 'student cannot read scores';
  assert (select count(*) from public.sheet_comments) = 0, 'student cannot read sheet comments';
  assert (select count(*) from public.audit_log) = 0, 'student cannot read audit log';
  assert (select count(*) from public.staff_group_overview()) = 0, 'student gets no staff overview';
  assert (select count(*) from public.group_people(test.gid(1))) = 4, 'group_people: 3 students + TA';
  assert (select count(*) from public.group_people(test.gid(1)) where uni is not null or legal_name is not null) = 0,
    'students never see UNI / legal name';
  assert test.gid(2) is not null;
end $t$;
select test.fails($$select * from public.group_people(test.gid(2))$$, 'Not allowed');
select test.fails($$select public.set_meeting_time(test.gid(1), now() + interval '9 days', now() + interval '9 days 30 min', 'Room')$$, 'Only the group''s TA%');
select test.fails($$select public.delete_meeting(test.gid(1))$$, 'Only the group''s TA%');
select test.fails($$update public.profiles set role = 'admin' where email = 'st001@columbia.edu'$$, 'Only admins%');
select test.fails($$insert into public.groups (name) values ('Sneaky')$$, '%row-level security%');
select test.fails($$insert into public.messages (group_id, author, body) values (test.gid(2), auth.uid(), 'hi')$$, '%row-level security%');
select test.fails($$insert into public.submissions (group_id, repo_url) values (test.gid(2), 'https://github.com/x/y')$$, '%row-level security%');
select test.fails($$insert into storage.objects (bucket_id, name) values ('submissions', test.gid(2) || '/a-x.ipynb')$$, '%row-level security%');
select test.fails($$insert into storage.objects (bucket_id, name) values ('submissions', test.gid(1) || '/a-x.exe')$$, '%row-level security%');
select test.fails($$insert into public.rubric_items (section, title, max_points) values ('written_code', 'x', 1)$$, '%row-level security%');
select test.fails($$insert into public.score_sheets (group_id) values (test.gid(1))$$, '%row-level security%');
-- Allowed writes
update public.profiles set preferred_name = 'Sam', profile_checked = true where email = 'st001@columbia.edu';
insert into public.submissions (group_id, repo_url, note) values (test.gid(1), 'https://github.com/x/y', 'draft');
insert into storage.objects (bucket_id, name) values ('submissions', test.gid(1) || '/abc-final.ipynb');
insert into public.messages (group_id, author, body) values (test.gid(1), auth.uid(), 'Hello group');
select public.save_availability(
  (select id from public.availability_windows),
  array[timestamptz '2026-12-14 10:00 America/New_York', timestamptz '2026-12-14 10:15 America/New_York',
        timestamptz '2026-12-14 10:30 America/New_York']);
select test.fails($$select public.save_availability((select id from public.availability_windows), array[timestamptz '2026-12-14 08:00 America/New_York'])$$, '%outside the availability window%');
select test.fails($$select public.save_availability((select id from public.availability_windows), array[timestamptz '2026-12-14 10:05 America/New_York'])$$, '%outside the availability window%');
do $t$ begin
  assert (select count(*) from public.availability) = 3, 'student saved availability';
end $t$;
reset role;
\echo ok  student isolation

-- ── Other student in another group can't see st001's data ──
select test.login('st004@columbia.edu');
set role authenticated;
do $t$ begin
  assert (select count(*) from public.groups) = 1 and (select name from public.groups) = 'Group 002', 'st004 sees only Group 002';
  assert (select count(*) from public.submissions) = 0, 'no other group submissions';
  assert (select count(*) from storage.objects) = 0, 'no other group files, even by path';
  assert (select count(*) from public.messages) = 0, 'no other group messages';
  assert (select count(*) from public.availability) = 0, 'no other group availability';
  assert (select count(*) from public.profiles where email = 'st001@columbia.edu') = 0, 'cannot see st001';
end $t$;
reset role;
\echo ok  cross-group isolation

-- ── TA ta01: groups 1, 16, 31, 46, 61, 76, 91 ──
select test.login('ta01@columbia.edu');
set role authenticated;
do $t$ begin
  assert (select count(*) from public.groups) = 7, 'ta01 sees exactly 7 assigned groups';
  assert not exists (select 1 from public.groups where name = 'Group 002'), 'ta01 cannot see Group 002';
  assert (select count(*) from public.staff_group_overview()) = 7, 'overview: 7 groups';
  assert (select count(*) from public.roster) = 22, 'ta01 roster: self + 21 students';
  assert (select count(*) from public.rubric_items) = 4, 'TA reads rubric';
  assert (select count(*) from public.group_people(test.gid(1)) where uni is not null) = 4, 'TA sees UNIs';
  assert (select count(*) from public.messages) = 1, 'TA sees group thread';
  assert (select count(*) from public.availability) = 3, 'TA sees group availability';
  assert (select count(*) from storage.objects) = 1, 'TA sees group files';
  assert (select filled_count from public.staff_group_overview() where name = 'Group 001') = 1, 'filled count';
end $t$;
select test.fails($$select * from public.group_people(test.gid(2))$$, 'Not allowed');
select test.fails($$select public.set_meeting_time(test.gid(2), now() + interval '9 days', now() + interval '9 days 30 min', 'Room')$$, 'Only the group''s TA%');
select test.fails($$insert into public.rubric_items (section, title, max_points) values ('written_code', 'x', 1)$$, '%row-level security%');
-- Windows: update is silently filtered by RLS (0 rows), not an error.
do $t$ begin
  assert test.rows($$update public.availability_windows set closes_at = now() + interval '30 days'$$) = 0, 'TA cannot edit window dates';
end $t$;
-- Meetings
select public.set_meeting_time(test.gid(1), '2026-12-15 14:00 America/New_York', '2026-12-15 14:30 America/New_York', 'CS@CU SLC in Schermerhorn');
select test.fails($$select public.set_meeting_time(test.gid(1), '2026-12-16 16:00 America/New_York', '2026-12-16 16:30 America/New_York', 'CS@CU SLC in Schermerhorn')$$, 'Write a short reason%');
select public.set_meeting_time(test.gid(1), '2026-12-16 16:00 America/New_York', '2026-12-16 16:30 America/New_York', 'CS@CU SLC in Schermerhorn', 'TA conflict');
select public.set_meeting_locked(test.gid(1), false);
do $t$ begin
  assert (select version from public.meetings where group_id = test.gid(1)) = 2, 'version bumped on change';
  assert (select count(*) from public.meeting_changes) = 1, 'change recorded';
end $t$;
select test.fails($$select public.delete_meeting(test.gid(2))$$, 'Only the group''s TA%');
select test.fails($$insert into public.meetings (group_id, starts_at, ends_at, location) values (test.gid(16), now(), now() + interval '1 hour', 'x')$$, '%row-level security%');
-- Grading
insert into public.score_sheets (group_id) values (test.gid(1));
insert into public.scores (sheet_id, rubric_item_id, student_email, points)
select s.id, r.id, null, 8 from public.score_sheets s, public.rubric_items r
where s.group_id = test.gid(1) and r.title = 'Correctness';
insert into public.scores (sheet_id, rubric_item_id, student_email, points)
select s.id, r.id, 'st001@columbia.edu', 9 from public.score_sheets s, public.rubric_items r
where s.group_id = test.gid(1) and r.title = 'Explains own code';
select test.fails($$update public.scores set points = 99 where student_email is null$$, 'Points for%');
select test.fails($$insert into public.scores (sheet_id, rubric_item_id, student_email, points) select s.id, r.id, 'st004@columbia.edu', 1 from public.score_sheets s, public.rubric_items r where r.title = 'Answers questions'$$, 'Code-review items need%');
select test.fails($$insert into public.scores (sheet_id, rubric_item_id, student_email, points) select s.id, r.id, null, 1 from public.score_sheets s, public.rubric_items r where r.title = 'Correctness'$$, '%scores_unique%');
insert into public.sheet_comments (sheet_id, student_email, body) select id, null, 'Solid project' from public.score_sheets;
-- Submitting needs every question scored for every student (or the student marked no show)
select test.fails($$select public.submit_score_sheet(test.gid(1))$$, '% still blank.%');
insert into public.scores (sheet_id, rubric_item_id, student_email, points)
select s.id, r.id, m.email, 0 from public.score_sheets s cross join public.rubric_items r
left join public.group_members m on m.group_id = s.group_id and r.section = 'code_review'
where s.group_id = test.gid(1) and (r.section = 'written_code' or m.email is not null)
on conflict do nothing;
select public.submit_score_sheet(test.gid(1));
do $t$ begin
  assert test.rows($$update public.scores set points = 1$$) = 0, 'TA cannot edit after submit';
  assert test.rows($$update public.score_sheets set status = 'draft'$$) = 0, 'TA cannot reopen sheet';
  assert (select written_total from public.staff_group_overview() where name = 'Group 001') = 8, 'written total';
  assert (select review_total from public.staff_group_overview() where name = 'Group 001') = 9, 'review total';
end $t$;
reset role;
\echo ok  TA scope, meetings, grading

-- ── Student again: sees the meeting change, still no scores ──
select test.login('st001@columbia.edu');
set role authenticated;
do $t$ begin
  assert (select version from public.meetings) = 2, 'student sees updated meeting';
  assert (select locked from public.meetings) = false, 'student sees tentative';
  assert (select count(*) from public.meeting_changes) = 1, 'student sees change for banner';
  assert (select count(*) from public.scores) = 0 and (select count(*) from public.score_sheets) = 0, 'still no scores';
  assert (select count(*) from public.audit_log) = 0, 'still no audit';
end $t$;
insert into public.meeting_seen (user_id, meeting_id, version) select auth.uid(), id, version from public.meetings;
reset role;
\echo ok  student sees meeting, not scores

-- ── Deadline enforcement ──
update public.availability_windows set closes_at = now() - interval '1 minute' where group_id = test.gid(1);
select test.login('st001@columbia.edu');
set role authenticated;
select test.fails($$select public.save_availability((select id from public.availability_windows), array[timestamptz '2026-12-15 10:00 America/New_York'])$$, '%row-level security%');
do $t$ begin
  assert test.rows($$delete from public.availability$$) = 0, 'closed window: student cannot delete';
end $t$;
select test.fails($$select public.set_window_reopened(test.gid(1), true)$$, 'Only the group''s TA%');
reset role;
select test.login('ta01@columbia.edu');
set role authenticated;
select public.set_window_reopened(test.gid(1), true);
-- TA may edit their own availability even when closed
reset role;
select test.login('st001@columbia.edu');
set role authenticated;
select public.save_availability((select id from public.availability_windows), array[timestamptz '2026-12-15 10:00 America/New_York']);
reset role;
\echo ok  availability deadline + reopen

-- ── Submissions: uploader may delete only within an hour ──
update public.submissions set created_at = now() - interval '2 hours';
update storage.objects set created_at = now() - interval '2 hours';
select test.login('st001@columbia.edu');
set role authenticated;
do $t$ begin
  assert test.rows($$delete from public.submissions$$) = 0, 'uploader cannot delete after 1 hour';
  assert test.rows($$delete from storage.objects$$) = 0, 'uploader cannot delete file after 1 hour';
end $t$;
reset role;
\echo ok  submission delete window

-- ── Messages: no edits after 10 minutes ──
select set_config('request.jwt.claims', '', false);
update public.messages set created_at = now() - interval '11 minutes';
select test.login('st001@columbia.edu');
set role authenticated;
select test.fails($$update public.messages set body = 'edited'$$, '%10 minutes%');
reset role;
\echo ok  message edit window

-- ── Admin ──
select test.login('head1@columbia.edu');
set role authenticated;
do $t$ begin
  assert (select count(*) from public.groups) = 100, 'admin sees all groups';
  assert (select count(*) from public.roster) = 318, 'admin sees whole roster';
  assert (select count(*) from public.staff_group_overview()) = 100, 'admin overview: all';
  assert (select count(*) from public.audit_log where entity = 'meetings') >= 2, 'meeting changes audited';
end $t$;
insert into public.rubric_items (section, title, max_points, sort) values ('written_code', 'Tests', 5, 3);
do $t$ declare rid uuid; begin
  select id into rid from public.rubric_items where title = 'Correctness';
  update public.rubric_items set title = 'Correctness (edited)' where id = rid;
  assert exists (select 1 from public.scores where rubric_item_id = rid), 'scores stay associated with edited item';
end $t$;
select test.fails($$update public.rubric_items set max_points = 1 where title = 'Correctness (edited)'$$, 'Max points cannot be below%');
select test.fails($$delete from public.rubric_items where title = 'Correctness (edited)'$$, 'Cannot delete a rubric item with scores%');
select public.reopen_score_sheet(test.gid(1));
update public.scores set points = 7 where student_email is null and rubric_item_id = (select id from public.rubric_items where title = 'Correctness (edited)');
-- The new 'Tests' item is blank, so resubmitting needs it scored
select test.fails($$select public.submit_score_sheet(test.gid(1))$$, '1 score is still blank.%');
insert into public.scores (sheet_id, rubric_item_id, student_email, points)
select s.id, r.id, m.email, 0 from public.score_sheets s cross join public.rubric_items r
left join public.group_members m on m.group_id = s.group_id and r.section = 'code_review'
where s.group_id = test.gid(1) and (r.section = 'written_code' or m.email is not null)
on conflict do nothing;
select public.submit_score_sheet(test.gid(1));
update public.scores set points = 6 where student_email is null and rubric_item_id = (select id from public.rubric_items where title = 'Correctness (edited)');  -- admin edit after submit: allowed + audited
do $t$ begin
  assert exists (select 1 from public.audit_log where entity = 'scores' and action = 'update'), 'post-submit score edit audited';
end $t$;
select public.import_roster(
  '[{"uni":"new1","email":"New1@Columbia.edu","legal_name":"New Student","role":"student"}]'::jsonb,
  '[{"group_name":"Group 001","member_emails":["st001@columbia.edu","st002@columbia.edu","new1@columbia.edu"],"ta_email":"ta01@columbia.edu","project_title":"Renamed"}]'::jsonb);
do $t$ begin
  assert (select count(*) from public.group_members where group_id = test.gid(1)) = 3, 'import replaced members';
  assert exists (select 1 from public.group_members where email = 'new1@columbia.edu'), 'new student added';
  assert not exists (select 1 from public.group_members where email = 'st003@columbia.edu'), 'st003 removed from Group 001 explicitly by import';
end $t$;
select public.log_view_as('st001@columbia.edu');
select test.fails($$select public.delete_student_data('nope')$$, 'Confirmation text%');
select public.delete_student_data('DELETE STUDENT DATA');
do $t$ begin
  assert (select count(*) from public.scores) = 0 and (select count(*) from public.submissions) = 0, 'student data deleted';
end $t$;
reset role;
\echo ok  admin powers

-- ── Non-admin can't call admin RPCs ──
select test.login('ta01@columbia.edu');
set role authenticated;
select test.fails($$select public.import_roster('[]', '[]')$$, 'Admins only');
select test.fails($$select public.delete_student_data('DELETE STUDENT DATA')$$, 'Admins only');
select test.fails($$select public.reopen_score_sheet(test.gid(1))$$, 'Only an admin%');
reset role;

-- ── TAs set windows for their own groups only ──
begin;
select test.login('ta01@columbia.edu');
set role authenticated;
select test.fails($$select public.upsert_windows(array[test.gid(2)], '2026-12-14', '2026-12-23', '09:00', '21:00', 15, 30, null, now())$$, 'You can only set windows for your own groups');
select test.fails($$select public.upsert_windows(array[test.gid(1), test.gid(2)], '2026-12-14', '2026-12-23', '09:00', '21:00', 15, 30, null, now())$$, 'You can only set windows for your own groups');
do $t$ begin
  assert public.upsert_windows(null, '2026-12-14', '2026-12-23', '10:00', '20:00', 15, 30, 'Mudd 1', '2026-12-12 23:59 America/New_York')
    = (select count(*) from public.ta_assignments where ta_email = 'ta01@columbia.edu'), 'TA null = all own groups';
  assert public.upsert_windows(array[test.gid(1)], '2026-12-15', '2026-12-16', '09:00', '12:00', 15, 30, null, now()) = 1, 'TA one group';
end $t$;
reset role;
do $t$ begin
  assert (select day_start from public.availability_windows where group_id = test.gid(1)) = '09:00', 'one-group update applied';
  assert (select closes_at from public.availability_windows where group_id = test.gid(1)) <= now(), 'TA sets deadline';
  assert not exists (select 1 from public.availability_windows w where w.default_location = 'Mudd 1'
    and not exists (select 1 from public.ta_assignments t where t.group_id = w.group_id and t.ta_email = 'ta01@columbia.edu')),
    'TA did not touch other groups';
end $t$;
rollback;
select test.login('st001@columbia.edu');
set role authenticated;
select test.fails($$select public.upsert_windows(null, '2026-12-14', '2026-12-23', '09:00', '21:00', 15, 30, null, now())$$, 'Only TAs and admins%');
reset role;
\echo ok  TA windows

-- ── TA's own availability ──
begin;
select test.login('ta01@columbia.edu');
set role authenticated;
do $t$ begin
  assert public.save_ta_availability(array['2026-12-14 14:00Z', '2026-12-14 14:15Z']::timestamptz[]) = 2, 'TA saves own times';
  assert public.save_ta_availability(array['2026-12-14 15:00Z']::timestamptz[]) = 1, 'save replaces';
  assert (select count(*) from public.ta_availability) = 1, 'TA reads own';
end $t$;
select test.fails($$insert into public.ta_availability (user_id, slot_start) values (auth.uid(), now())$$, '%');
reset role;
select test.login('st001@columbia.edu');
set role authenticated;
do $t$ begin assert (select count(*) from public.ta_availability) = 0, 'students can''t see TA availability'; end $t$;
select test.fails($$select public.save_ta_availability(array[now()])$$, 'Only TAs and admins%');
reset role;
select test.login('ta02@columbia.edu');
set role authenticated;
do $t$ begin assert (select count(*) from public.ta_availability) = 1, 'other staff can see it'; end $t$;
reset role;
rollback;
\echo ok  TA availability

-- ── TA deletes a meeting time ──
begin;
select test.login('ta01@columbia.edu');
set role authenticated;
select public.delete_meeting(test.gid(1));
do $t$ begin
  assert (select count(*) from public.meetings where group_id = test.gid(1)) = 0, 'meeting deleted';
  assert (select count(*) from public.meeting_changes) = 0, 'its change history goes too';
end $t$;
reset role;
do $t$ begin
  assert exists (select 1 from public.audit_log where entity = 'meetings' and action ilike '%delete%'), 'delete is audited';
end $t$;
rollback;
\echo ok  delete meeting

-- ── Confirmation email sent: shared, cleared by a time change ──
begin;
select test.login('ta01@columbia.edu');
set role authenticated;
select public.set_confirmation_sent(test.gid(1), true);
do $t$ begin
  assert (select confirmation_sent_version = version and confirmation_sent_by = auth.uid() from public.meetings where group_id = test.gid(1)), 'marked sent';
end $t$;
select public.set_meeting_time(test.gid(1), '2026-12-17 16:00 America/New_York', '2026-12-17 16:20 America/New_York', 'CS@CU SLC in Schermerhorn', 'moved');
do $t$ begin
  assert (select confirmation_sent_version is distinct from version from public.meetings where group_id = test.gid(1)), 'time change clears it';
end $t$;
select test.fails($$select public.set_confirmation_sent(test.gid(2), true)$$, 'Only the group''s TA%');
select public.set_reminder_sent(test.gid(1), true);
do $t$ begin
  assert (select reminder_sent_version = version and reminder_sent_by = auth.uid() from public.meetings where group_id = test.gid(1)), 'reminder marked sent';
end $t$;
select public.set_reminder_sent(test.gid(1), false);
do $t$ begin
  assert (select reminder_sent_version is null from public.meetings where group_id = test.gid(1)), 'reminder unticked';
end $t$;
select test.fails($$select public.set_reminder_sent(test.gid(2), true)$$, 'Only the group''s TA%');
reset role;
select test.login('st001@columbia.edu');
set role authenticated;
select test.fails($$select public.set_confirmation_sent(test.gid(1), true)$$, 'Only the group''s TA%');
reset role;
rollback;
\echo ok  confirmation sent

-- ── Gradescope-style scoring: adjustment, no-show, incomplete (Group 016: ta01; st046–st048) ──
begin;
select test.login('ta01@columbia.edu');
set role authenticated;
insert into public.score_sheets (group_id) values (test.gid(16));
-- 'Explains own code' (max 10): 9 + 0.5 is fine, 9 + 1.5 is over, an adjustment needs a score first
insert into public.scores (sheet_id, rubric_item_id, student_email, points, adjustment)
select s.id, r.id, 'st046@columbia.edu', 9, 0.5 from public.score_sheets s, public.rubric_items r
where s.group_id = test.gid(16) and r.title = 'Explains own code';
select test.fails($$update public.scores set adjustment = 1.5 where student_email = 'st046@columbia.edu'$$, 'With the adjustment%');
select test.fails($$insert into public.scores (sheet_id, rubric_item_id, student_email, points, adjustment) select s.id, r.id, 'st047@columbia.edu', null, 0.5 from public.score_sheets s, public.rubric_items r where s.group_id = test.gid(16) and r.title = 'Answers questions'$$, 'Pick a score%');
do $t$ begin
  assert (select review_total from public.staff_group_overview() where name = 'Group 016') = 9.5, 'overview counts the adjustment';
end $t$;
-- No-show: every code-review item becomes 0 and stays 0
select public.set_no_show(test.gid(16), 'st046@columbia.edu', true);
do $t$ begin
  assert (select count(*) from public.scores sc join public.rubric_items r on r.id = sc.rubric_item_id
          where sc.student_email = 'st046@columbia.edu' and r.section = 'code_review' and sc.points = 0 and sc.adjustment = 0) = 2,
    'no-show zeroes every code-review item';
end $t$;
select test.fails($$update public.scores set points = 5 where student_email = 'st046@columbia.edu'$$, '%no-show%');
select test.fails($$select public.set_no_show(test.gid(16), 'st001@columbia.edu', true)$$, 'No-shows must be students in this group');
select public.set_no_show(test.gid(16), 'st046@columbia.edu', false);
do $t$ begin
  assert (select count(*) from public.scores where student_email = 'st046@columbia.edu' and points is not null) = 0, 'unmarking clears the 0s';
end $t$;
-- Incomplete keeps scores and can still be submitted
select public.set_sheet_incomplete(test.gid(16), true);
select public.submit_score_sheet(test.gid(16));
do $t$ begin
  assert (select incomplete and status = 'submitted' from public.score_sheets where group_id = test.gid(16)), 'incomplete sheet submits';
end $t$;
select test.fails($$select public.set_sheet_incomplete(test.gid(16), false)$$, '%submitted%');
select test.fails($$select public.set_no_show(test.gid(2), 'st004@columbia.edu', true)$$, 'Not allowed');
reset role;
select test.login('st046@columbia.edu');
set role authenticated;
select test.fails($$select public.set_no_show(test.gid(16), 'st046@columbia.edu', true)$$, 'Not allowed');
select test.fails($$select public.set_sheet_incomplete(test.gid(16), true)$$, 'Not allowed');
reset role;
rollback;
\echo ok  gradescope scoring

-- ── TA closes and reopens one group's availability ──
begin;
select test.login('ta01@columbia.edu');
set role authenticated;
select public.set_window_open(test.gid(1), false);
do $t$ begin
  assert (select closes_at <= now() and not reopened from public.availability_windows where group_id = test.gid(1)), 'closed now';
end $t$;
select test.fails($$select public.set_window_open(test.gid(2), false)$$, 'Only the group''s TA%');
select public.set_window_open(test.gid(1), true);
do $t$ begin
  assert (select reopened from public.availability_windows where group_id = test.gid(1)), 'reopened';
end $t$;
reset role;
select test.login('st001@columbia.edu');
set role authenticated;
select test.fails($$select public.set_window_open(test.gid(1), false)$$, 'Only the group''s TA%');
reset role;
rollback;
\echo ok  open/close one group

-- ── Admin acts as a student ──
begin;
select test.login('st001@columbia.edu');
set role authenticated;
select test.fails($$select public.start_acting_as('st002@columbia.edu')$$, 'Admins only%');
reset role;
select test.login('head1@columbia.edu');
set role authenticated;
select test.fails($$select public.start_acting_as('nobody@columbia.edu')$$, '%not signed in yet%');
select public.start_acting_as('ST001@columbia.edu');
do $t$ begin
  assert (public.whoami() -> 'acting_as' ->> 'email') = 'st001@columbia.edu', 'whoami shows target';
  assert (public.whoami() -> 'self' ->> 'email') = 'head1@columbia.edu', 'whoami keeps self';
  assert (select count(*) from public.groups) = 1, 'sees only the student''s group';
  assert (select count(*) from public.audit_log) = 0, 'admin powers off while acting';
end $t$;
insert into public.messages (group_id, author, body)
  values (test.gid(1), (select id from public.profiles where email = 'st001@columbia.edu'), 'posted while acting');
select test.fails($$insert into public.messages (group_id, author, body) values (test.gid(2), auth.uid(), 'x')$$, '%row-level security%');
insert into public.submissions (group_id, repo_url) values (test.gid(1), 'https://github.com/x/y');
do $t$ begin
  assert (select u.email from public.submissions s join public.profiles u on u.id = s.uploaded_by
          where s.repo_url = 'https://github.com/x/y') = 'st001@columbia.edu', 'upload belongs to the student';
end $t$;
delete from public.submissions where repo_url = 'https://github.com/x/y';
select test.fails($$update public.profiles set role = 'admin' where email = 'st001@columbia.edu'$$, 'Only admins%');
select public.stop_acting_as();
do $t$ begin
  assert (public.whoami() -> 'acting_as') = 'null'::jsonb, 'stopped';
  assert (select count(*) from public.groups) > 1, 'admin again';
  assert exists (select 1 from public.audit_log where action = 'delete' and entity = 'submissions'
    and actor = (select id from public.profiles where email = 'head1@columbia.edu')), 'audit keeps the real admin';
  assert exists (select 1 from public.audit_log where action = 'act_as_start'), 'start logged';
end $t$;
reset role;
-- expired rows are ignored
insert into private.acting_as (admin_id, target_id, expires_at)
  select a.id, s.id, now() - interval '1 minute' from public.profiles a, public.profiles s
  where a.email = 'head1@columbia.edu' and s.email = 'st001@columbia.edu';
select test.login('head1@columbia.edu');
set role authenticated;
do $t$ begin assert (select count(*) from public.groups) > 1, 'expired act-as ignored'; end $t$;
reset role;
rollback;
\echo ok  act as

-- ── anon gets nothing ──
set role anon;
select test.fails($$select * from public.groups$$, 'permission denied%');
select test.fails($$select public.staff_group_overview()$$, 'permission denied%');
reset role;
\echo ok  RPC permissions, anon

-- ── Courseworks IDs: admins only ──
begin;
insert into public.courseworks_ids (uni, student, canvas_id) values ('st001', 'One, Student', '123');
select test.login('st001@columbia.edu');
set role authenticated;
do $t$ begin assert (select count(*) from public.courseworks_ids) = 0, 'student cannot read courseworks ids'; end $t$;
select test.fails($$insert into public.courseworks_ids (uni) values ('x1')$$, '%row-level security%');
reset role;
select test.login('ta01@columbia.edu');
set role authenticated;
do $t$ begin assert (select count(*) from public.courseworks_ids) = 0, 'TA cannot read courseworks ids'; end $t$;
reset role;
select test.login('head1@columbia.edu');
set role authenticated;
do $t$ begin assert (select canvas_id from public.courseworks_ids where uni = 'st001') = '123', 'admin reads courseworks ids'; end $t$;
insert into public.courseworks_ids (uni, canvas_id) values ('st002', '456');
reset role;
rollback;
\echo ok  courseworks ids

-- ── Scores stay hidden from students (own and teammates') and from TAs of other groups ──
begin;
insert into public.score_sheets (group_id) values (test.gid(1));
insert into public.scores (sheet_id, rubric_item_id, student_email, points)
  select sh.id, ri.id, 'st001@columbia.edu', 1
  from public.score_sheets sh, public.rubric_items ri
  where sh.group_id = test.gid(1) and ri.section = 'code_review' order by ri.sort limit 1;
insert into public.sheet_comments (sheet_id, student_email, body)
  select id, 'st001@columbia.edu', 'private note' from public.score_sheets where group_id = test.gid(1);
do $t$ begin assert (select count(*) from public.scores) >= 1, 'setup: a score exists'; end $t$;
select test.login('st001@columbia.edu');   -- the scored student
set role authenticated;
do $t$ begin
  assert (select count(*) from public.score_sheets) = 0, 'scored student sees no sheet';
  assert (select count(*) from public.scores) = 0, 'scored student sees no scores';
  assert (select count(*) from public.sheet_comments) = 0, 'scored student sees no comments';
  assert (select count(*) from public.staff_group_overview()) = 0, 'scored student gets no totals';
end $t$;
reset role;
select test.login('st002@columbia.edu');   -- a teammate
set role authenticated;
do $t$ begin
  assert (select count(*) from public.scores) = 0, 'teammate sees no scores';
  assert (select count(*) from public.sheet_comments) = 0, 'teammate sees no comments';
end $t$;
reset role;
select test.login('ta02@columbia.edu');    -- TA of other groups
set role authenticated;
do $t$ begin
  assert (select count(*) from public.score_sheets where group_id = test.gid(1)) = 0, 'other TA sees no sheet';
  assert (select count(*) from public.scores) = 0, 'other TA sees no scores';
  assert not exists (select 1 from public.staff_group_overview() where group_id = test.gid(1)), 'other TA gets no totals';
end $t$;
reset role;
select test.login('ta01@columbia.edu');    -- the group's TA
set role authenticated;
do $t$ begin assert (select count(*) from public.scores) >= 1, 'group TA sees the scores'; end $t$;
reset role;
rollback;
\echo ok  scores hidden from students, teammates, other TAs

\echo ALL RLS TESTS PASSED
