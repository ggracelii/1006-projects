// "Add to Google Calendar" links and .ics files for meetings.

export interface CalendarMeeting {
  id: string;
  version: number;
  starts_at: string;
  ends_at: string;
  location: string;
  groupName: string;
  members: string[];
  ta: string;
  siteUrl: string;
  updatedAt?: string;
  /** Emails added as guests on the Google Calendar event (the TA's invite). Students' own button has none. */
  guests?: string[];
}

/** 20261208T190000Z */
export function icsDate(d: string | Date): string {
  return new Date(d)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

// The group number is in the description, not the title.
export function eventTitle() {
  return '[ENGI1006] Final Project Code Review';
}

export function eventDescription(m: CalendarMeeting) {
  return [
    `Group: ${m.groupName}`,
    `Members: ${m.members.join(', ')}`,
    `TA: ${m.ta}`,
    `Location: ${m.location}`,
    `Details: ${m.siteUrl}`,
  ].join('\n');
}

export function googleCalendarUrl(m: CalendarMeeting): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: eventTitle(),
    dates: `${icsDate(m.starts_at)}/${icsDate(m.ends_at)}`,
    details: eventDescription(m),
    location: m.location,
    ctz: 'America/New_York',
  });
  if (m.guests?.length) params.set('add', [...new Set(m.guests)].join(','));
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** Escape text per RFC 5545 §3.3.11. */
export function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Fold lines longer than 75 octets (RFC 5545 §3.1). */
export function foldLine(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let curLen = 0;
  for (const ch of line) {
    const len = new TextEncoder().encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (curLen + len > limit) {
      out.push(cur);
      cur = '';
      curLen = 0;
    }
    cur += ch;
    curLen += len;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/**
 * One VEVENT with a stable UID per meeting and SEQUENCE = version, so
 * re-importing after a change updates the event instead of duplicating it.
 */
export function buildIcs(m: CalendarMeeting, now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ENGI 1006//Final Project Hub//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:meeting-${m.id}@engi1006-hub`,
    `SEQUENCE:${m.version}`,
    `DTSTAMP:${icsDate(now)}`,
    `LAST-MODIFIED:${icsDate(m.updatedAt ?? now)}`,
    `DTSTART:${icsDate(m.starts_at)}`,
    `DTEND:${icsDate(m.ends_at)}`,
    `SUMMARY:${icsEscape(eventTitle())}`,
    `DESCRIPTION:${icsEscape(eventDescription(m))}`,
    `LOCATION:${icsEscape(m.location)}`,
    `URL:${m.siteUrl}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

export function downloadIcs(m: CalendarMeeting) {
  const blob = new Blob([buildIcs(m)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `engi1006-code-review-${m.groupName.replace(/\W+/g, '-').toLowerCase()}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
