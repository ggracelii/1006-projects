-- ENGI 1006 final project code review rubric (Fall 2026). Data, not a migration: run once in the SQL
-- editor on the real project, while no scores exist (the rubric locks itself once grading starts).
-- Half points are given with the point adjustment on the score sheet (e.g. +0.5), as in Gradescope.

begin;
delete from public.rubric_items;

insert into public.rubric_items (section, title, max_points, sort, description, levels) values
('code_review', '3.1 Code Walkthrough', 5, 1,
$d$For each student, randomly choose one of the tasks that the group implemented correctly or nearly correctly, and ask them to walk you through all of the code in that cell.

In many cases, the variables they use in one cell will have been initialized in a prior one; they don't have to explain how it was initialized (since that's in a different cell), but they should know what it represents.

As you are reviewing the students' code, look for Python features like:
• List comprehensions
• Dictionary comprehensions
• Pandas queries
• Matplotlib functions
• Using the "zip" function to iterate over two lists, e.g. for a, b in zip(lst1, lst2)
Make mental notes of these, as you will need to ask students about them in 3.2.

Do not give any feedback until all students have answered this question. Do not tell students their specific grades, but you can correct any mistakes they made if applicable.

Half points (e.g. 3.5 or 4.5) are fine if the response lies between two levels: use the point adjustment.$d$,
'[
  {"points": 5, "description": "Has a clear understanding of the code, possibly with minor detail-related errors that can likely be attributed to nervousness, misspeaking, etc."},
  {"points": 4, "description": "Has a clear understanding of the code but has one or more minor detail-related errors that demonstrate a slight misunderstanding of the task"},
  {"points": 3, "description": "Has a general understanding of the code but has one or more significant errors that demonstrate a misunderstanding of the code or of the task"},
  {"points": 2, "description": "Seems to have some familiarity with the code and/or task but cannot explain what the code is doing"},
  {"points": 1, "description": "Appears to have some understanding of Python in general but no specific understanding of the code or the task"},
  {"points": 0, "description": "Is unable to formulate any reasonable response to the question"}
]'::jsonb),

('code_review', '3.2 Python Features', 2, 2,
$d$Ask each student to describe one of the Python features from the list in 3.1 by indicating the part of the code with that feature:
• If possible, it should be a different part of the code from what they explained in their walkthrough
• Each student should be asked about a different feature

If you cannot find different Python features to ask the students about, ask them to do another walkthrough for a different task instead, and grade it out of 2 points instead of 5.

If they don't even have enough code written to do that, leave this question ungraded and notify the instructor after the meeting.

Half points (e.g. 0.5 or 1.5) are fine if the response is between two levels: use the point adjustment.$d$,
'[
  {"points": 2, "description": "Has a clear understanding of the feature, possibly with minor detail-related errors that can likely be attributed to nervousness, misspeaking, etc."},
  {"points": 1, "description": "Has a general understanding of the feature but has one or more errors that demonstrate a misunderstanding"},
  {"points": 0, "description": "Is unable to formulate any reasonable explanation of the feature"}
]'::jsonb),

('code_review', '3.3 Modifying Code', 3, 3,
$d$Ask each student one of the questions below. Choose a different option for each student. Try to select questions about code that the student did not walk through in 3.1, and try to ask each student to change code for a different task.

Option #1: Modify the code for one of these tasks so that it shows the results (printed and in the chart) for all boroughs except Manhattan:
• Task 1.1
• Task 1.2
• Task 2.1
• Task 3.1
They may not modify the list containing borough names, but rather must modify the code that calculates and/or displays the results.

Option #2: Modify the code for one of these tasks so that all bars in the chart are the same color except for Manhattan, which should be a different color:
• Task 1.2
• Task 2.1
• Task 3.1

Option #3: Modify the code for Task 1.3 so that it shows the average energy use for years between 1800 and 2026 (inclusive).

Option #4 (group of three only): Modify the code for Task 4.1 to show the five types of buildings with highest EUI except for "Zoo". The output should still show five types, but not "Zoo". The one that wasn't there before but should be shown now is "Other - Recreation".

Half points (e.g. 1.5 or 2.5) are fine if the response is between two levels: use the point adjustment.$d$,
'[
  {"points": 3, "description": "Clearly understands how to correctly modify the code with no assistance"},
  {"points": 2, "description": "Has a general understanding of how to modify the code but would need a small amount of assistance in correctly doing so"},
  {"points": 1, "description": "Seems to have some understanding of how to write Python code and/or which part of the code would have to change, but would need a significant amount of assistance in correctly doing so"},
  {"points": 0, "description": "Is unable to make any reasonable attempt to modify the code"}
]'::jsonb);
commit;

select title, max_points, jsonb_array_length(levels) as levels from public.rubric_items order by sort;
