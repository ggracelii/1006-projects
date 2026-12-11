// Courseworks (Canvas) grade import file. Same student columns Canvas exports (Student, ID, SIS User ID,
// SIS Login ID, Root Account, Section), filled from the Courseworks IDs stored on the hub (loaded from a
// Gradebook export), plus one new assignment column with the code review score. Canvas uses the student
// columns only to identify rows, and asks for the points possible of a new column on import.

export { parseCsv } from './csv';

export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    const t = v == null ? '' : String(v);
    return /[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  // BOM so Excel and Canvas read it as UTF-8 (names with accents).
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** One student's Courseworks identifiers (a row of public.courseworks_ids). */
export interface CourseworksId {
  uni: string;
  student: string;
  canvas_id: string;
  sis_user_id: string;
  root_account: string;
  section: string;
}

/** Student rows of a Courseworks Gradebook export (skips "Points Possible" and rows without a UNI login). */
export function idsFromExport(exported: string[][]): CourseworksId[] {
  const [header, ...body] = exported;
  const col = (name: string) => (header ?? []).findIndex((h) => h.trim() === name);
  const login = col('SIS Login ID');
  if (!header || login < 0 || col('Student') < 0 || col('ID') < 0)
    throw new Error('This doesn’t look like a Courseworks Gradebook export (no "Student" / "ID" / "SIS Login ID" columns).');
  const get = (r: string[], name: string) => (col(name) < 0 ? '' : (r[col(name)] ?? '').trim());
  const out = new Map<string, CourseworksId>();
  for (const r of body) {
    const uni = (r[login] ?? '').trim().toLowerCase();
    // UNIs only: skips Canvas's "Test Student" (whose login is a long hash) and blank rows.
    if (!/^[a-z]{2,4}\d{1,5}$/.test(uni)) continue;
    out.set(uni, {
      uni,
      student: get(r, 'Student'),
      canvas_id: get(r, 'ID'),
      sis_user_id: get(r, 'SIS User ID'),
      root_account: get(r, 'Root Account'),
      section: get(r, 'Section'),
    });
  }
  return [...out.values()];
}

export interface CourseworksResult {
  rows: (string | number | null)[][];
  /** Students who got a score. */
  filled: number;
  /** Students left blank: no submitted score sheet yet. */
  blank: string[];
  /** Students with no stored Courseworks IDs (written with their UNI only). */
  noIds: string[];
}

/**
 * @param students every hub student (test students already removed)
 * @param ids stored Courseworks IDs by UNI
 * @param scores UNI -> score, for students whose score sheet is submitted
 */
export function courseworksExport(
  students: { name: string; uni: string }[],
  ids: Map<string, CourseworksId>,
  scores: Map<string, number>,
  column: string,
  maxPoints: number,
): CourseworksResult {
  const rows: (string | number | null)[][] = [
    ['Student', 'ID', 'SIS User ID', 'SIS Login ID', 'Root Account', 'Section', column],
    ['Points Possible', '', '', '', '', '', maxPoints],
  ];
  const res: CourseworksResult = { rows, filled: 0, blank: [], noIds: [] };
  const list = students.map((s) => {
    const uni = s.uni.trim().toLowerCase();
    return { uni, id: ids.get(uni), name: ids.get(uni)?.student || s.name };
  });
  for (const s of list.sort((a, b) => a.name.localeCompare(b.name) || a.uni.localeCompare(b.uni))) {
    const score = scores.get(s.uni);
    if (score != null) res.filled++;
    else res.blank.push(s.uni);
    if (!s.id) res.noIds.push(s.uni);
    rows.push([
      s.name,
      s.id?.canvas_id ?? '',
      s.id?.sis_user_id ?? '',
      s.uni,
      s.id?.root_account ?? '',
      s.id?.section ?? '',
      score ?? null,
    ]);
  }
  return res;
}
