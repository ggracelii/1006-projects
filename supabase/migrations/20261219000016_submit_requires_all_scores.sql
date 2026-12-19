-- Submitting a score sheet now needs a score for every question: each code-review question for every
-- student in the group who isn't marked no-show, plus each written-code (group) question.
-- A sheet marked incomplete (demo not finished in time) can still be submitted with blanks.
-- Sheets already submitted are left as they are; this only checks new submissions.
create or replace function public.submit_score_sheet(gid uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.score_sheets;
  missing int;
begin
  if not private.can_grade_group(gid) then raise exception 'Not allowed'; end if;
  select * into s from public.score_sheets where group_id = gid and status = 'draft' for update;
  if not found then raise exception 'There is no draft score sheet for this group'; end if;

  if not s.incomplete then
    select count(*) into missing
    from public.rubric_items i
    join lateral (
      select m.email from public.group_members m
      where i.section = 'code_review' and m.group_id = gid and not (lower(m.email) = any (s.no_shows))
      union all
      select null::text where i.section = 'written_code'
    ) who on true
    where not exists (
      select 1 from public.scores sc
      where sc.sheet_id = s.id and sc.rubric_item_id = i.id
        and sc.student_email is not distinct from who.email and sc.points is not null
    );
    if missing > 0 then
      raise exception '% score% still blank. Score every question for every student, or mark the student no show.',
        missing, case when missing = 1 then ' is' else 's are' end;
    end if;
  end if;

  update public.score_sheets set status = 'submitted', submitted_at = now(), submitted_by = private.uid()
  where id = s.id;
end $$;
