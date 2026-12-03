// Time helpers. Everything is stored in UTC and shown in America/New_York.
export const TZ = 'America/New_York';

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Wall-clock parts of an instant in New York. */
export function nyParts(d: Date) {
  const p: Record<string, number> = {};
  for (const { type, value } of partsFmt.formatToParts(d)) {
    if (type !== 'literal') p[type] = Number(value);
  }
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second };
}

/** Offset of New York from UTC at an instant, in minutes (e.g. -300 for EST). */
function nyOffsetMinutes(d: Date): number {
  const p = nyParts(d);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}

/** The instant at which New York wall-clock time reads y-m-d h:min. */
export function nyToUtc(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let offset = nyOffsetMinutes(new Date(guess));
  let t = guess - offset * 60000;
  // Re-check once: the offset can differ on either side of a DST switch.
  const offset2 = nyOffsetMinutes(new Date(t));
  if (offset2 !== offset) {
    offset = offset2;
    t = guess - offset * 60000;
  }
  return new Date(t);
}

/** "2026-12-14" → {year, month, day} */
export function parseDate(s: string) {
  const [year, month, day] = s.split('-').map(Number);
  return { year, month, day };
}

/** "09:00" or "09:00:00" → minutes after midnight */
export function parseTime(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + (m || 0);
}

/** Calendar dates from start to end inclusive, as "YYYY-MM-DD". */
export function dateRange(start: string, end: string): string[] {
  const out: string[] = [];
  const a = parseDate(start);
  const b = parseDate(end);
  let t = Date.UTC(a.year, a.month - 1, a.day);
  const stop = Date.UTC(b.year, b.month - 1, b.day);
  while (t <= stop) {
    out.push(new Date(t).toISOString().slice(0, 10));
    t += 86400000;
  }
  return out;
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts });
const weekdayMonthDay = fmt({ weekday: 'short', month: 'short', day: 'numeric' });
const timeOnly = fmt({ hour: 'numeric', minute: '2-digit' });
const timeNoPeriod = fmt({ hour: 'numeric', minute: '2-digit', hour12: true });

const clean = (s: string) => s.replace(/,/g, '').replace(/ /g, ' ');

/** "Tue Dec 8" */
export function fmtDay(d: Date | string): string {
  return clean(weekdayMonthDay.format(new Date(d)));
}
/** "2:00 PM" */
export function fmtTime(d: Date | string): string {
  return clean(timeOnly.format(new Date(d)));
}
/** "Tue Dec 8, 2:00 PM" */
export function fmtDateTime(d: Date | string): string {
  return `${fmtDay(d)}, ${fmtTime(d)}`;
}
/** "Tue Dec 8, 2:00–2:30 PM" (or across a period boundary "11:30 AM–12:00 PM"). */
export function fmtRange(start: Date | string, end: Date | string): string {
  const s = fmtTime(start);
  const e = fmtTime(end);
  const sp = s.slice(-2);
  const ep = e.slice(-2);
  const sameDay = fmtDay(start) === fmtDay(end);
  if (!sameDay) return `${fmtDateTime(start)} – ${fmtDateTime(end)}`;
  const left = sp === ep ? clean(timeNoPeriod.format(new Date(start))).replace(/ (AM|PM)$/, '') : s;
  return `${fmtDay(start)}, ${left}–${e}`;
}

/** "in 3 days", "2 hours ago" — only as a hint next to a real date. */
export function relative(d: Date | string, now = new Date()): string {
  const diff = new Date(d).getTime() - now.getTime();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (abs < 3600000) return rtf.format(Math.round(diff / 60000), 'minute');
  if (abs < 86400000) return rtf.format(Math.round(diff / 3600000), 'hour');
  return rtf.format(Math.round(diff / 86400000), 'day');
}

/** For <input type="datetime-local"> in New York time. */
export function toNyInput(d: Date | string | null): string {
  if (!d) return '';
  const p = nyParts(new Date(d));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}
export function fromNyInput(s: string): Date {
  const [date, time] = s.split('T');
  const { year, month, day } = parseDate(date);
  const mins = parseTime(time);
  return nyToUtc(year, month, day, Math.floor(mins / 60), mins % 60);
}
