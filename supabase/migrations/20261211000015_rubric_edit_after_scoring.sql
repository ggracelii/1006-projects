-- Rubric text and order may change after grading starts. Scores refer to item IDs,
-- so keep those IDs stable and protect scored items from deletion or a lower max.
create or replace function private.guard_rubric() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.scores where rubric_item_id = old.id) then
      raise exception 'Cannot delete a rubric item with scores';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and new.max_points < old.max_points and exists (
    select 1 from public.scores
    where rubric_item_id = old.id and points + adjustment > new.max_points
  ) then
    raise exception 'Max points cannot be below an existing score';
  end if;

  return new;
end $$;
