// Score sheet totals and CSV export rows.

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

/** One row per student: UNI, name, group, TA, written total, review total, overall, then each item's points. */
export function exportRows(students: ExportStudent[], items: RubricItem[], scores: ScoreRow[]) {
  const sorted = sortRubric(items);
  const bySheet = new Map<string, Map<string, ScoreRow>>();
  for (const s of scores) {
    const m = bySheet.get(s.sheet_id) ?? new Map();
    m.set(scoreKey(s.rubric_item_id, s.student_email), s);
    bySheet.set(s.sheet_id, m);
  }
  const header = [
    'uni',
    'name',
    'email',
    'group',
    'ta',
    'sheet_status',
    'written_code_total',
    'code_review_total',
    'overall_total',
    ...sorted.map((i) => `${i.section === 'written_code' ? 'written' : 'review'}: ${i.title}`),
  ];
  const rows = students.map((st) => {
    const m = (st.sheetId && bySheet.get(st.sheetId)) || new Map<string, ScoreRow>();
    const w = writtenTotal(sorted, m);
    const r = reviewTotal(sorted, m, st.email);
    const itemPoints = sorted.map((i) => {
      const s = m.get(scoreKey(i.id, i.section === 'written_code' ? null : st.email));
      return s?.points ?? '';
    });
    return [st.uni, st.name, st.email, st.group, st.ta, st.sheetStatus, w, r, w + r, ...itemPoints];
  });
  return [header, ...rows];
}
