// Courseworks (Canvas) grade import. Start from the Gradebook export Canvas gives you, keep its student
// columns, and add one new assignment column with the code review score. Canvas ignores the student
// columns on import (they only identify the row) and asks for the points possible of a new column.
// Runs in the browser; the file never leaves the admin's machine.

export { parseCsv } from './csv';

export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    const t = v == null ? '' : String(v);
    return /[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  // BOM so Excel and Canvas read it as UTF-8 (names with accents).
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Canvas's reserved, identifying columns, kept as they are. */
const ID_COLUMNS = ['Student', 'ID', 'SIS User ID', 'SIS Login ID', 'Integration ID', 'Root Account', 'Section'];

export interface CourseworksResult {
  rows: (string | number | null)[][];
  /** Courseworks students who got a score. */
  filled: number;
  /** Courseworks students left blank: on the hub but no submitted score yet. */
  blank: string[];
  /** Courseworks students the hub doesn't know (by UNI). */
  notOnHub: string[];
  /** Hub UNIs with a score that aren't in the Courseworks file. */
  notInCourseworks: string[];
}

/**
 * @param exported the Courseworks Gradebook export, parsed
 * @param scores UNI (lowercase) -> score, for students with a submitted score sheet
 * @param hubUnis every student UNI on the hub (lowercase)
 * @param column the new assignment's name
 */
export function courseworksImport(
  exported: string[][],
  scores: Map<string, number>,
  hubUnis: Set<string>,
  column: string,
  maxPoints: number,
): CourseworksResult {
  const [header, ...body] = exported;
  if (!header) throw new Error('The file is empty.');
  const login = header.indexOf('SIS Login ID');
  const name = header.indexOf('Student');
  if (login < 0 || name < 0)
    throw new Error('This doesn’t look like a Courseworks Gradebook export (no "Student" / "SIS Login ID" columns).');
  if (header.includes(column)) throw new Error(`The file already has a "${column}" column.`);
  const keep = header.map((h, i) => (ID_COLUMNS.includes(h.trim()) ? i : -1)).filter((i) => i >= 0);

  const out: (string | number | null)[][] = [[...keep.map((i) => header[i]), column]];
  const seen = new Set<string>();
  const res: CourseworksResult = { rows: out, filled: 0, blank: [], notOnHub: [], notInCourseworks: [] };
  for (const r of body) {
    if (r.every((c) => c.trim() === '')) continue;
    const ids = keep.map((i) => r[i] ?? '');
    const uni = (r[login] ?? '').trim().toLowerCase();
    // Canvas's "Points Possible" row (and any other row without a student login) passes through.
    if (!uni) {
      const isPoints = (r[name] ?? '').trim() === 'Points Possible';
      out.push([...ids, isPoints ? maxPoints : null]);
      continue;
    }
    seen.add(uni);
    const score = scores.get(uni);
    if (score != null) res.filled++;
    else if (hubUnis.has(uni)) res.blank.push(uni);
    else res.notOnHub.push(uni);
    out.push([...ids, score ?? null]);
  }
  res.notInCourseworks = [...scores.keys()].filter((u) => !seen.has(u)).sort();
  return res;
}

/**
 * The same import file without a Courseworks export to start from: one row per hub student, matched in
 * Courseworks by SIS Login ID (the UNI). Canvas IDs are left blank because the hub doesn't have them.
 */
export function courseworksFromHub(
  students: { name: string; uni: string }[],
  scores: Map<string, number>,
  column: string,
  maxPoints: number,
): CourseworksResult {
  const rows: (string | number | null)[][] = [
    ['Student', 'ID', 'SIS User ID', 'SIS Login ID', 'Section', column],
    ['Points Possible', '', '', '', '', maxPoints],
  ];
  const res: CourseworksResult = { rows, filled: 0, blank: [], notOnHub: [], notInCourseworks: [] };
  for (const s of [...students].sort((a, b) => a.name.localeCompare(b.name) || a.uni.localeCompare(b.uni))) {
    const uni = s.uni.trim().toLowerCase();
    const score = scores.get(uni);
    if (score != null) res.filled++;
    else res.blank.push(uni);
    rows.push([s.name, '', '', uni, '', score ?? null]);
  }
  return res;
}
