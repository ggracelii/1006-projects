-- DEV/TEST SEED ONLY. Fake people; never load into the real project.
-- 300 students in 100 groups of 3, 15 TAs (~7 groups each), 2 head TAs + 1 professor.
-- Emails are fake UNIs at columbia.edu / barnard.edu (the roster only allows those domains).

insert into public.roster (email, uni, legal_name, role)
select format('st%s@%s.edu', lpad(i::text, 3, '0'), case when i % 7 = 0 then 'barnard' else 'columbia' end),
       format('st%s', lpad(i::text, 3, '0')),
       format('Student %s', lpad(i::text, 3, '0')),
       'student'
from generate_series(1, 300) i;

insert into public.roster (email, uni, legal_name, role)
select format('ta%s@columbia.edu', lpad(i::text, 2, '0')), format('ta%s', lpad(i::text, 2, '0')),
       format('Teaching Assistant %s', i), 'ta'
from generate_series(1, 15) i;

insert into public.roster (email, uni, legal_name, role) values
  ('head1@columbia.edu', 'head1', 'Head TA One', 'admin'),
  ('head2@columbia.edu', 'head2', 'Head TA Two', 'admin'),
  ('prof@columbia.edu',  'prof1', 'Professor', 'admin');

insert into public.groups (name, project_title)
select format('Group %s', lpad(i::text, 3, '0')), format('Project %s', i)
from generate_series(1, 100) i;

insert into public.group_members (group_id, email)
select g.id, r.email
from public.groups g
join public.roster r on r.role = 'student'
 and (substring(r.uni from 3)::int - 1) / 3 + 1 = substring(g.name from 7)::int;

insert into public.ta_assignments (group_id, ta_email)
select g.id, format('ta%s@columbia.edu', lpad(((substring(g.name from 7)::int - 1) % 15 + 1)::text, 2, '0'))
from public.groups g;

-- Sample rubric (replace with the real one in the Rubric page).
insert into public.rubric_items (section, title, description, max_points, sort) values
  ('written_code', 'Correctness', 'Program does what the project asked.', 10, 1),
  ('written_code', 'Code style', 'Readable names, functions, comments.', 5, 2),
  ('code_review', 'Explains own code', 'Can walk through what their part does and why.', 10, 1),
  ('code_review', 'Answers questions', 'Handles follow-up questions about design choices.', 5, 2);

-- Sample availability windows: Dec 14–23 2026, 9 AM–9 PM, fill by Dec 11 11:59 PM Eastern.
insert into public.availability_windows (group_id, start_date, end_date, day_start, day_end, closes_at)
select id, '2026-12-14', '2026-12-23', '09:00', '21:00', timestamptz '2026-12-11 23:59 America/New_York'
from public.groups;
