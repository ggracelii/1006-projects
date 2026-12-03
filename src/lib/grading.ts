// Score sheet totals and the score spreadsheet rows.

export interface RubricItem {
  id: string;
  section: 'written_code' | 'code_review';
  title: string;
  description: string | null;
  max_points: number;
  sort: number;
}

export interface ScoreRow {
  sheet_id: string;
  rubric_item_id: string;
  student_email: string | null;
  points: number | null;
  comment: string | null;
}

export const scoreKey = (itemId: string, email: string | null) => `${itemId}|${email ?? ''}`;

export function sortRubric(items: RubricItem[]) {
  return [...items].sort((a, b) => a.section.localeCompare(b.section) * -1 || a.sort - b.sort || a.title.localeCompare(b.title));
}

export function writtenTotal(items: RubricItem[], scores: Map<string, ScoreRow>) {
  return items.filter((i) => i.section === 'written_code').reduce((t, i) => t + Number(scores.get(scoreKey(i.id, null))?.points ?? 0), 0);
}

export function reviewTotal(items: RubricItem[], scores: Map<string, ScoreRow>, email: string) {
  return items.filter((i) => i.section === 'code_review').reduce((t, i) => t + Number(scores.get(scoreKey(i.id, email))?.points ?? 0), 0);
}

export const maxFor = (items: RubricItem[], section: RubricItem['section']) =>
  items.filter((i) => i.section === section).reduce((t, i) => t + Number(i.max_points), 0);

export interface ExportStudent {
  uni: string;
  name: string;
  email: string;
  group: string;
  ta: string;
  sheetId: string | null;
  sheetStatus: string;
}

/** Spreadsheet export: UNI, TA, review date, one column per rubric item (follows the rubric), total. */
export function scoreSheetRows(students: (ExportStudent & { review: string })[], items: RubricItem[], scores: ScoreRow[]) {
  const sorted = sortRubric(items);
  const bySheet = new Map<string, Map<string, ScoreRow>>();
  for (const s of scores) {
    const m = bySheet.get(s.sheet_id) ?? new Map();
    m.set(scoreKey(s.rubric_item_id, s.student_email), s);
    bySheet.set(s.sheet_id, m);
  }
  const header = ['UNI', 'TA', 'Review date', ...sorted.map((i) => `${i.title} (/${Number(i.max_points)})`), 'Total'];
  const rows = students.map((st) => {
    const m = (st.sheetId && bySheet.get(st.sheetId)) || new Map<string, ScoreRow>();
    const points = sorted.map((i) => {
      const p = m.get(scoreKey(i.id, i.section === 'written_code' ? null : st.email))?.points;
      return p === null || p === undefined ? null : Number(p);
    });
    const total = points.some((p) => p !== null) ? writtenTotal(sorted, m) + reviewTotal(sorted, m, st.email) : null;
    return [st.uni, st.ta, st.review, ...points, total];
  });
  return [header, ...rows];
}
