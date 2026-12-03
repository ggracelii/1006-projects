import { dateRange, fmtRange, nyToUtc, parseDate, parseTime } from './time';

export interface WindowShape {
  start_date: string;
  end_date: string;
  day_start: string;
  day_end: string;
  slot_minutes: number;
  meeting_minutes: number;
}

export interface Grid {
  days: string[]; // "YYYY-MM-DD"
  rowsPerDay: number;
  /** slots[dayIndex][row] = ISO instant (UTC) of the slot start */
  slots: string[][];
  /** minutes after midnight for each row label */
  rowMinutes: number[];
}

/** The window's grid of slot start instants, built in New York wall-clock time (DST-safe). */
export function buildGrid(w: WindowShape): Grid {
  const days = dateRange(w.start_date, w.end_date);
  const start = parseTime(w.day_start);
  const end = parseTime(w.day_end);
  const rowMinutes: number[] = [];
  for (let m = start; m + w.slot_minutes <= end; m += w.slot_minutes) rowMinutes.push(m);
  const slots = days.map((d) => {
    const { year, month, day } = parseDate(d);
    return rowMinutes.map((m) => nyToUtc(year, month, day, Math.floor(m / 60), m % 60).toISOString());
  });
  return { days, rowsPerDay: rowMinutes.length, slots, rowMinutes };
}

/** Normalise any timestamp string to the ISO form used as grid keys. */
export const isoKey = (t: string) => new Date(t).toISOString();

export interface Person {
  id: string; // profile id
  name: string;
  kind: 'student' | 'ta';
}

export interface Candidate {
  start: string;
  end: string;
  studentsFree: string[]; // names
  studentsTotal: number;
  taFree: boolean;
  allFree: boolean;
  label: string;
}

/**
 * Rank meeting start times. A candidate needs `meeting_minutes / slot_minutes`
 * consecutive slots on the same day. Ranking: everyone free (students + TA) first,
 * then most students free, then TA free, then earliest.
 */
export function bestSlots(grid: Grid, w: WindowShape, people: Person[], freeByUser: Map<string, Set<string>>, limit = 5): Candidate[] {
  const need = Math.max(1, Math.round(w.meeting_minutes / w.slot_minutes));
  const students = people.filter((p) => p.kind === 'student');
  const tas = people.filter((p) => p.kind === 'ta');
  const out: Candidate[] = [];
  for (const daySlots of grid.slots) {
    for (let r = 0; r + need <= daySlots.length; r++) {
      const run = daySlots.slice(r, r + need);
      const freeAll = (p: Person) => {
        const s = freeByUser.get(p.id);
        return !!s && run.every((t) => s.has(t));
      };
      const studentsFree = students.filter(freeAll);
      const taFree = tas.length > 0 && tas.some(freeAll);
      if (studentsFree.length === 0 && !taFree) continue;
      const start = run[0];
      const end = new Date(new Date(start).getTime() + w.meeting_minutes * 60000).toISOString();
      const allFree = studentsFree.length === students.length && taFree;
      const n = studentsFree.length + (taFree ? 1 : 0);
      const total = students.length + tas.length;
      out.push({
        start,
        end,
        studentsFree: studentsFree.map((p) => p.name),
        studentsTotal: students.length,
        taFree,
        allFree,
        label: `${fmtRange(start, end)} — ${allFree ? `all ${total} free` : `${n} of ${total} free${taFree ? '' : ', TA not free'}`}`,
      });
    }
  }
  out.sort(
    (a, b) =>
      Number(b.allFree) - Number(a.allFree) ||
      b.studentsFree.length - a.studentsFree.length ||
      Number(b.taFree) - Number(a.taFree) ||
      a.start.localeCompare(b.start),
  );
  return out.slice(0, limit);
}

/** Count of free people per slot, students and TAs separately. */
export function heat(people: Person[], freeByUser: Map<string, Set<string>>) {
  const students = new Map<string, string[]>();
  const tas = new Map<string, string[]>();
  for (const p of people) {
    const target = p.kind === 'ta' ? tas : students;
    for (const t of freeByUser.get(p.id) ?? []) {
      const arr = target.get(t) ?? [];
      arr.push(p.name);
      target.set(t, arr);
    }
  }
  return { students, tas };
}
