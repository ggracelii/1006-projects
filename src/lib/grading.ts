// Score sheet totals and the score spreadsheet rows.

export interface RubricLevel {
  points: number;
  description: string;
}

export interface RubricItem {
  id: string;
  section: 'written_code' | 'code_review';
  title: string;
  description: string | null;
  max_points: number;
  sort: number;
  /** Gradescope-style levels, highest first. Empty: the TA types the points. */
  levels?: RubricLevel[];
}

export interface ScoreRow {
  sheet_id: string;
  rubric_item_id: string;
  student_email: string | null;
  points: number | null;
  /** Point adjustment on top of the chosen level (e.g. +0.5); points + adjustment stays within 0..max. */
  adjustment?: number;
  comment: string | null;
}

/** The score that counts: chosen points plus adjustment, or null when nothing is chosen. */
export const effective = (s: ScoreRow | undefined) => (s?.points == null ? null : Number(s.points) + Number(s.adjustment ?? 0));

export const scoreKey = (itemId: string, email: string | null) => `${itemId}|${email ?? ''}`;

export function sortRubric(items: RubricItem[]) {
  return [...items].sort((a, b) => a.section.localeCompare(b.section) * -1 || a.sort - b.sort || a.title.localeCompare(b.title));
}

export function writtenTotal(items: RubricItem[], scores: Map<string, ScoreRow>) {
  return items.filter((i) => i.section === 'written_code').reduce((t, i) => t + (effective(scores.get(scoreKey(i.id, null))) ?? 0), 0);
}

export function reviewTotal(items: RubricItem[], scores: Map<string, ScoreRow>, email: string) {
  return items.filter((i) => i.section === 'code_review').reduce((t, i) => t + (effective(scores.get(scoreKey(i.id, email))) ?? 0), 0);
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
  noShow?: boolean;
  incomplete?: boolean;
}

/**
 * Spreadsheet export: UNI, TA, review date, one column per rubric item (follows the rubric; adjusted score),
 * total, then No show / Incomplete flags.
 */
export function scoreSheetRows(students: (ExportStudent & { review: string })[], items: RubricItem[], scores: ScoreRow[]) {
  const sorted = sortRubric(items);
  const bySheet = new Map<string, Map<string, ScoreRow>>();
  for (const s of scores) {
    const m = bySheet.get(s.sheet_id) ?? new Map();
    m.set(scoreKey(s.rubric_item_id, s.student_email), s);
    bySheet.set(s.sheet_id, m);
  }
  const header = [
    'UNI',
    'TA',
    'Review date',
    ...sorted.map((i) => `${i.title} (/${Number(i.max_points)})`),
    'Total',
    'No show',
    'Incomplete',
  ];
  const rows = students.map((st) => {
    const m = (st.sheetId && bySheet.get(st.sheetId)) || new Map<string, ScoreRow>();
    const points = sorted.map((i) => {
      return effective(m.get(scoreKey(i.id, i.section === 'written_code' ? null : st.email)));
    });
    const total = points.some((p) => p !== null) ? writtenTotal(sorted, m) + reviewTotal(sorted, m, st.email) : null;
    return [st.uni, st.ta, st.review, ...points, total, st.noShow ? 'Yes' : '', st.incomplete ? 'Yes' : ''];
  });
  return [header, ...rows];
}

/** Points for display: 4.5, 10, never 0.30000000000000004. */
export const fmtPts = (n: number) => String(Math.round(n * 100) / 100);

/** Shown above the code review questions on every score sheet. */
export const REVIEW_INSTRUCTIONS = [
  'Each student will be asked three questions (3.1, 3.2, 3.3).',
  "Record the students' scores here, but do not tell them the score unless asked.",
  "Students are not allowed to help each other or answer each other's questions.",
  'Online reviews: the student answering must (a) have their camera on and (b) share their entire desktop. If they are unable to, have them answer the question anyway.',
  "If you are concerned a student may be referring to other resources while answering, do not tell them. Make a note of it in the comments (including which code you asked about) and the instructor will follow up.",
  'Half points: pick the closer level, then use the point adjustment (e.g. +0.5).',
  'No show: if a student does not attend, mark them as a no-show (their code review scores become 0).',
  "Incomplete: if the demo can't be finished in time, mark the whole review incomplete. Scores you entered are kept.",
]

/** One question's grading state on the score sheet. `adjustment` is the raw text of the adjustment box. */
export interface ScoreEntry {
  points: number | null;
  adjustment: string;
  comment: string;
}

export const adjNumber = (e: ScoreEntry) => (e.adjustment.trim() === '' ? 0 : Number(e.adjustment));

/** Why an entry can't be saved yet, or null when it's fine (mirrors the database check). */
export function entryProblem(e: ScoreEntry, max: number): string | null {
  const adj = adjNumber(e);
  if (!Number.isFinite(adj)) return 'Adjustment must be a number';
  if (adj !== 0 && e.points == null) return 'Pick a level before adjusting';
  if (e.points != null && (e.points + adj < 0 || e.points + adj > max))
    return `With the adjustment the score must stay between 0 and ${max}`;
  return null;
}

/** "ENGI1006_Final_Project_Code_Review_2026-12-11_Courseworks.csv" (date in New York time). */
export function exportFileName(kind: string, ext: string, now = new Date()) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    now,
  );
  return `ENGI1006_Final_Project_Code_Review_${day}_${kind}.${ext}`;
}
