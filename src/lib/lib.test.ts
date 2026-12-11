import { describe, expect, it } from 'vitest';
import { fmtDateTime, fmtRange, fromNyInput, nyToUtc, toNyInput } from './time';
import { bestSlots, buildGrid, type Person } from './slots';
import { buildIcs, foldLine, googleCalendarUrl, icsEscape } from './calendar';
import { parseCsv } from './csv';
import { previewImport } from './importRoster';
import { parseNotebook } from './notebook';
import { highlightPython } from './highlight';
import { entryProblem, exportFileName, fmtPts, scoreSheetRows, type RubricItem } from './grading';
import { buildXlsx, crc32 } from './xlsx';
import { confirmationEmail, emailHtml, fmtLong, fmtLongRange, gmailComposeUrl, nudgeEmail, plainBody, reminderEmail } from './email';
import { sortGroups } from '../components/GroupTable';
import { emailDue } from '../components/GroupSchedule';
import { isTestStudent } from './groups';
import { courseworksExport, idsFromExport, toCsv } from './courseworks';
import type { OverviewRow } from './types';

describe('time zones', () => {
  it('converts New York wall time to UTC in winter (EST, UTC-5)', () => {
    expect(nyToUtc(2026, 12, 8, 14, 0).toISOString()).toBe('2026-12-08T19:00:00.000Z');
  });
  it('converts in summer (EDT, UTC-4)', () => {
    expect(nyToUtc(2026, 7, 1, 9, 30).toISOString()).toBe('2026-07-01T13:30:00.000Z');
  });
  it('handles the day DST ends (Nov 1 2026)', () => {
    expect(nyToUtc(2026, 11, 1, 0, 0).toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(nyToUtc(2026, 11, 1, 12, 0).toISOString()).toBe('2026-11-01T17:00:00.000Z');
  });
  it('handles the day DST starts (Mar 8 2026)', () => {
    expect(nyToUtc(2026, 3, 8, 1, 0).toISOString()).toBe('2026-03-08T06:00:00.000Z');
    expect(nyToUtc(2026, 3, 8, 12, 0).toISOString()).toBe('2026-03-08T16:00:00.000Z');
  });
  it('formats dates like "Tue Dec 8, 2:00 PM"', () => {
    expect(fmtDateTime('2026-12-08T19:00:00Z')).toBe('Tue Dec 8, 2:00 PM');
    expect(fmtRange('2026-12-08T19:00:00Z', '2026-12-08T19:30:00Z')).toBe('Tue Dec 8, 2:00–2:30 PM');
    expect(fmtRange('2026-12-08T16:30:00Z', '2026-12-08T17:30:00Z')).toBe('Tue Dec 8, 11:30 AM–12:30 PM');
  });
  it('round-trips datetime-local inputs in New York time', () => {
    expect(toNyInput('2026-12-11T04:59:00Z')).toBe('2026-12-10T23:59');
    expect(fromNyInput('2026-12-10T23:59').toISOString()).toBe('2026-12-11T04:59:00.000Z');
  });
});

describe('slot grid', () => {
  const w = {
    start_date: '2026-12-14',
    end_date: '2026-12-15',
    day_start: '09:00',
    day_end: '10:00',
    slot_minutes: 15,
    meeting_minutes: 30,
  };
  it('builds 15-minute rows per day', () => {
    const g = buildGrid(w);
    expect(g.days).toEqual(['2026-12-14', '2026-12-15']);
    expect(g.rowsPerDay).toBe(4);
    expect(g.slots[0][0]).toBe('2026-12-14T14:00:00.000Z');
    expect(g.slots[1][3]).toBe('2026-12-15T14:45:00.000Z');
  });
  it('keeps local hours across a DST change', () => {
    const g = buildGrid({ ...w, start_date: '2026-10-31', end_date: '2026-11-02' });
    expect(g.slots.map((d) => d[0])).toEqual(['2026-10-31T13:00:00.000Z', '2026-11-01T14:00:00.000Z', '2026-11-02T14:00:00.000Z']);
  });
  it('ranks slots where everyone is free first and needs consecutive slots', () => {
    const g = buildGrid(w);
    const people: Person[] = [
      { id: 'a', name: 'Ana', kind: 'student' },
      { id: 'b', name: 'Ben', kind: 'student' },
      { id: 't', name: 'TA', kind: 'ta' },
    ];
    const d0 = g.slots[0];
    const d1 = g.slots[1];
    const free = new Map([
      ['a', new Set([d0[0], d0[1], d1[2], d1[3]])],
      ['b', new Set([d0[0], d0[1], d1[2], d1[3]])],
      ['t', new Set([d1[2], d1[3], d0[0]])],
    ]);
    const best = bestSlots(g, w, people, free);
    expect(best[0].start).toBe(d1[2]);
    expect(best[0].allFree).toBe(true);
    expect(best[0].label).toBe('Tue Dec 15, 9:30–10:00 AM — all 3 free');
    expect(best[1].start).toBe(d0[0]);
    expect(best[1].taFree).toBe(false);
    // d1[3] alone can't fit a 30-minute meeting
    expect(best.some((c) => c.start === d1[3])).toBe(false);
  });
});

describe('calendar', () => {
  const m = {
    id: 'abc',
    version: 3,
    starts_at: '2026-12-08T19:00:00Z',
    ends_at: '2026-12-08T19:30:00Z',
    location: 'CS@CU SLC in Schermerhorn',
    groupName: 'Group 001',
    members: ['Ana', 'Ben'],
    ta: 'Tess',
    siteUrl: 'https://example.test',
  };
  it('builds an .ics with stable UID and SEQUENCE = version', () => {
    const ics = buildIcs(m, new Date('2026-12-01T00:00:00Z'));
    expect(ics).toContain('UID:meeting-abc@engi1006-hub');
    expect(ics).toContain('SEQUENCE:3');
    expect(ics).toContain('DTSTART:20261208T190000Z');
    expect(ics).toContain('DTEND:20261208T193000Z');
    expect(ics).toContain('SUMMARY:[ENGI1006] Final Project Code Review\r\n');
    expect(ics).toContain('Group: Group 001');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });
  it('escapes and folds per RFC 5545', () => {
    expect(icsEscape('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const folded = foldLine('X'.repeat(160));
    expect(folded.split('\r\n ').map((s) => s.length)).toEqual([75, 74, 11]);
  });
  it('builds a Google Calendar link', () => {
    const url = new URL(googleCalendarUrl(m));
    expect(url.searchParams.get('dates')).toBe('20261208T190000Z/20261208T193000Z');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('add')).toBeNull();
    const invite = new URL(googleCalendarUrl({ ...m, guests: ['a@columbia.edu', 'b@barnard.edu', 'a@columbia.edu'] }));
    expect(invite.searchParams.get('add')).toBe('a@columbia.edu,b@barnard.edu');
  });
});

describe('csv', () => {
  it('parses quotes, commas and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
  });
});

describe('roster import preview', () => {
  const people = `uni,email,legal_name,role
ab1,AB1@columbia.edu,Ann B,student
cd2,cd2@barnard.edu,Cal D,student
ta1,ta1@columbia.edu,Tia A,ta
xx9,xx9@gmail.com,Bad Domain,student
ab1,dup@columbia.edu,Dup Uni,student`;
  it('flags bad domains, duplicate UNIs, unknown members, double membership, missing TA', () => {
    const groups = `group_name,member_emails,ta_email,project_title
G1,ab1@columbia.edu;cd2@barnard.edu,ta1@columbia.edu,Proj
G2,ab1@columbia.edu;zz@columbia.edu,,Proj2`;
    const p = previewImport(people, groups);
    expect(p.people[0].email).toBe('ab1@columbia.edu');
    const all = p.errors.join('\n');
    expect(all).toContain('xx9@gmail.com');
    expect(all).toContain('duplicate UNI ab1');
    expect(all).toContain('unknown email zz@columbia.edu');
    expect(all).toContain('ab1@columbia.edu is in two groups');
    expect(all).toContain('"G2" has no TA');
  });
  it('passes a clean import', () => {
    const p = previewImport(
      people.split('\n').slice(0, 4).join('\n'),
      'group_name,member_emails,ta_email,project_title\nG1,ab1@columbia.edu;cd2@barnard.edu,ta1@columbia.edu,Proj',
    );
    expect(p.errors).toEqual([]);
    expect(p.groups[0].member_emails).toEqual(['ab1@columbia.edu', 'cd2@barnard.edu']);
  });
  it('accepts Teachers College addresses but not other subdomains', () => {
    const p = previewImport('uni,email,legal_name,role\nez1,ez1@tc.columbia.edu,Ezra Z,student\nqq1,qq1@cs.columbia.edu,Q Q,student', '');
    expect(p.people[0].email).toBe('ez1@tc.columbia.edu');
    expect(p.errors).toEqual([expect.stringContaining('qq1@cs.columbia.edu')]);
  });
});

describe('notebook', () => {
  it('parses markdown, code, stream, image and error outputs', () => {
    const nb = parseNotebook(
      JSON.stringify({
        metadata: { language_info: { name: 'python' } },
        cells: [
          { cell_type: 'markdown', source: ['# Title\n', 'text'] },
          {
            cell_type: 'code',
            execution_count: 1,
            source: 'print(1)',
            outputs: [
              { output_type: 'stream', name: 'stdout', text: ['1\n'] },
              { output_type: 'display_data', data: { 'image/png': 'iVBOR\n', 'text/plain': '<Figure>' } },
              { output_type: 'error', ename: 'ValueError', evalue: 'bad', traceback: ['\u001b[31mValueError\u001b[0m: bad'] },
            ],
          },
        ],
      }),
    );
    expect(nb.cells[0].source).toBe('# Title\ntext');
    expect(nb.cells[1].outputs[0]).toEqual({ kind: 'text', text: '1\n', stream: 'stdout' });
    expect(nb.cells[1].outputs[1]).toEqual({ kind: 'image', mime: 'image/png', data: 'iVBOR' });
    expect(nb.cells[1].outputs[2]).toMatchObject({ kind: 'error', traceback: 'ValueError: bad' });
  });
  it('rejects non-JSON', () => {
    expect(() => parseNotebook('nope')).toThrow('not valid notebook JSON');
  });
  it('highlights python', () => {
    const toks = highlightPython('def f(x):  # hi\n    return "s" + 1');
    expect(toks.find((t) => t.text === 'def')?.kind).toBe('kw');
    expect(toks.find((t) => t.text === 'f')?.kind).toBe('fn');
    expect(toks.find((t) => t.text === '# hi')?.kind).toBe('com');
    expect(toks.find((t) => t.text === '"s"')?.kind).toBe('str');
    expect(toks.map((t) => t.text).join('')).toBe('def f(x):  # hi\n    return "s" + 1');
  });
});

describe('score spreadsheet', () => {
  it('has UNI, TA, review date, each adjusted item, total, no-show and incomplete', () => {
    const items: RubricItem[] = [
      { id: 'w1', section: 'written_code', title: 'Correctness', description: null, max_points: 10, sort: 1 },
      { id: 'r1', section: 'code_review', title: 'Explains', description: null, max_points: 5, sort: 1 },
    ];
    const base = { name: '', group: 'G1', ta: 'Tom', sheetStatus: 'submitted', review: 'Mon Dec 14, 3:00 PM' };
    const rows = scoreSheetRows(
      [
        { ...base, uni: 'a1', email: 'a@columbia.edu', sheetId: 's1', incomplete: true },
        { ...base, uni: 'b1', email: 'b@columbia.edu', sheetId: 's1', incomplete: true, noShow: true },
        { ...base, uni: 'c1', email: 'c@columbia.edu', sheetId: null, review: '' },
      ],
      items,
      [
        { sheet_id: 's1', rubric_item_id: 'w1', student_email: null, points: 8, comment: null },
        { sheet_id: 's1', rubric_item_id: 'r1', student_email: 'a@columbia.edu', points: 4, adjustment: 0.5, comment: null },
        { sheet_id: 's1', rubric_item_id: 'r1', student_email: 'b@columbia.edu', points: 0, comment: null },
      ],
    );
    expect(rows[0]).toEqual(['UNI', 'TA', 'Review date', 'Correctness (/10)', 'Explains (/5)', 'Total', 'No show', 'Incomplete']);
    expect(rows[1]).toEqual(['a1', 'Tom', 'Mon Dec 14, 3:00 PM', 8, 4.5, 12.5, '', 'Yes']);
    expect(rows[2]).toEqual(['b1', 'Tom', 'Mon Dec 14, 3:00 PM', 8, 0, 8, 'Yes', 'Yes']);
    expect(rows[3]).toEqual(['c1', 'Tom', '', null, null, null, '', '']);
  });

  it('checks point adjustments like the database does', () => {
    const e = (points: number | null, adjustment: string) => ({ points, adjustment, comment: '' });
    expect(entryProblem(e(4, '0.5'), 5)).toBeNull();
    expect(entryProblem(e(5, '-0.5'), 5)).toBeNull();
    expect(entryProblem(e(5, '0.5'), 5)).toMatch(/between 0 and 5/);
    expect(entryProblem(e(0, '-0.5'), 5)).toMatch(/between 0 and 5/);
    expect(entryProblem(e(null, '0.5'), 5)).toMatch(/Pick a level/);
    expect(entryProblem(e(null, ''), 5)).toBeNull();
    expect(entryProblem(e(3, 'abc'), 5)).toMatch(/number/);
    expect(fmtPts(0.1 + 0.2)).toBe('0.3');
    expect(fmtPts(4.5)).toBe('4.5');
  });

  it('reminder email names the time and expands the default place', () => {
    const r = reminderEmail({ starts_at: '2026-12-14T19:00:00Z', ends_at: '2026-12-14T19:20:00Z', location: 'CS@CU SLC in Schermerhorn' });
    expect(r.body).toContain('Monday, Dec 14 at 2:00–2:20 PM (ET)');
    expect(r.body).toContain('third floor of Schermerhorn');
  });

  it('writes a zip with the sheet', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const z = buildXlsx([
      ['UNI', 'Total'],
      ['a1', 12],
    ]);
    expect([z[0], z[1], z[2], z[3]]).toEqual([0x50, 0x4b, 3, 4]);
    expect(new TextDecoder().decode(z)).toContain('<v>12</v>');
  });
});

describe('template emails', () => {
  it('formats Eastern dates', () => {
    expect(fmtLong('2026-12-11T04:59:00Z')).toBe('Thursday, Dec 10 at 11:59 PM');
    expect(fmtLongRange('2026-12-12T19:00:00Z', '2026-12-12T19:20:00Z')).toBe('Saturday, Dec 12 at 2:00–2:20 PM');
  });
  it('builds the nudge and confirmation', () => {
    const n = nudgeEmail('2026-12-11T04:59:00Z');
    expect(n.subject).toBe('[ACTION REQUIRED] ENGI1006 Final Project Code Review');
    expect(n.body).toContain('by Thursday, Dec 10 at 11:59 PM (ET): ');
    expect(n.body).toContain('/schedule');
    expect(n.body).toContain('I’ll confirm a time');
    const c = confirmationEmail({
      starts_at: '2026-12-12T19:00:00Z',
      ends_at: '2026-12-12T19:20:00Z',
      location: 'CS@CU SLC in Schermerhorn',
    });
    expect(c.subject).toBe('ENGI1006 Code Review Scheduled');
    expect(c.body).toContain('Saturday, Dec 12 at 2:00–2:20 PM (ET)');
    expect(c.body).toContain('CS@CU Student Learning Center on the third floor of Schermerhorn');
  });
  it('formats lists and bold for Gmail, and strips the marks from plain text', () => {
    const body = 'Hi <you>,\n\nPlease:\n- Be **on time**.\n- Bring code.\n\nSteps:\n1. Demo\n2. Walkthrough\nBye';
    expect(emailHtml(body)).toBe(
      '<div>Hi &lt;you&gt;,</div><div><br></div><div>Please:</div><ul><li>Be <b>on time</b>.</li><li>Bring code.</li></ul>' +
        '<div><br></div><div>Steps:</div><ol><li>Demo</li><li>Walkthrough</li></ol><div>Bye</div>',
    );
    expect(plainBody(body)).toContain('- Be on time.');
    const r = reminderEmail({ starts_at: '2026-12-14T19:00:00Z', ends_at: '2026-12-14T19:20:00Z', location: '' });
    expect(emailHtml(r.body)).toContain('<b>parts you didn’t write</b>');
    expect(new URL(gmailComposeUrl(r, [])).searchParams.get('body')).not.toContain('**');
    expect(new URL(gmailComposeUrl({ ...r, body: '' }, [])).searchParams.get('body')).toBeNull();
  });

  it('puts students only in Bcc', () => {
    const u = new URL(
      gmailComposeUrl({ subject: 's', body: 'b' }, ['a@columbia.edu', 'b@columbia.edu', 'a@columbia.edu'], 'ta@columbia.edu'),
    );
    expect(u.searchParams.get('bcc')).toBe('a@columbia.edu,b@columbia.edu');
    expect(u.searchParams.get('to')).toBeNull();
    expect(u.searchParams.get('cc')).toBeNull();
    expect(u.searchParams.get('authuser')).toBe('ta@columbia.edu');
  });
});

describe('group table sorting', () => {
  const row = (name: string, extra: Partial<OverviewRow> = {}): OverviewRow => ({
    group_id: name,
    name,
    project_title: null,
    members: [],
    tas: [],
    member_count: 3,
    filled_count: 0,
    window_closes_at: null,
    window_reopened: null,
    meeting_starts: null,
    meeting_ends: null,
    meeting_locked: null,
    meeting_location: null,
    submission_count: 0,
    last_submission_at: null,
    sheet_status: 'not_started',
    written_total: null,
    review_total: null,
    ...extra,
  });
  const rows = [
    row('Group 010', { meeting_starts: '2026-12-14T15:00:00Z', sheet_status: 'submitted', tas: [{ email: 'b', name: 'Bo' }] }),
    row('Group 002', { tas: [{ email: 'a', name: 'Al' }] }),
    row('Group 100', { meeting_starts: '2026-12-12T15:00:00Z', sheet_status: 'draft' }),
  ];
  const names = (r: OverviewRow[]) => r.map((g) => g.name.slice(-3));
  it('sorts group numbers numerically both ways', () => {
    expect(names(sortGroups(rows, 'group', 'asc'))).toEqual(['002', '010', '100']);
    expect(names(sortGroups(rows, 'group', 'desc'))).toEqual(['100', '010', '002']);
  });
  it('puts blanks last in either direction', () => {
    expect(names(sortGroups(rows, 'meeting', 'asc'))).toEqual(['100', '010', '002']);
    expect(names(sortGroups(rows, 'meeting', 'desc'))).toEqual(['010', '100', '002']);
    expect(names(sortGroups(rows, 'ta', 'desc'))).toEqual(['010', '002', '100']);
  });
  it('sorts scores by sheet status', () => {
    expect(names(sortGroups(rows, 'scores', 'asc'))).toEqual(['002', '100', '010']);
  });
});

describe('export file names', () => {
  it('use the course, the assignment and the New York date', () => {
    expect(exportFileName('Courseworks', 'csv', new Date('2026-12-12T03:30:00Z'))).toBe(
      'ENGI1006_Final_Project_Code_Review_2026-12-11_Courseworks.csv',
    );
    expect(exportFileName('Scores', 'xlsx', new Date('2026-12-12T15:00:00Z'))).toBe(
      'ENGI1006_Final_Project_Code_Review_2026-12-12_Scores.xlsx',
    );
  });
});

describe('test students', () => {
  it('are recognised by their -test UNI', () => {
    expect(['gll2114-test', 'cdm6-test', 'FOA2008-TEST'].every(isTestStudent)).toBe(true);
    expect(['gll2114', 'cdm6', 'foa2008', 'ab1234', '', null].some(isTestStudent)).toBe(false);
  });
});

describe('courseworks import', () => {
  const exported = parseCsv(
    '\uFEFFStudent,ID,SIS User ID,SIS Login ID,Root Account,Section,Quiz 1 (17),Current Score\r\n' +
      '    Points Possible,,,,,,6.00,(read only)\r\n' +
      '"Doe, Jane",1,111,ab1234,cw,ENGI 1006,5,80\r\n' +
      '"Lee, Sam",2,222,cd5678,cw,ENGI 1006,6,90\r\n' +
      'Test Student,3,,9f8e7d6c5b4a39281706f5e4d3c2b1a0deadbeef,cw,ENGI 1006,,\r\n',
  );
  it('reads the student IDs from a Gradebook export', () => {
    const ids = idsFromExport(exported);
    expect(ids).toEqual([
      { uni: 'ab1234', student: 'Doe, Jane', canvas_id: '1', sis_user_id: '111', root_account: 'cw', section: 'ENGI 1006' },
      { uni: 'cd5678', student: 'Lee, Sam', canvas_id: '2', sis_user_id: '222', root_account: 'cw', section: 'ENGI 1006' },
    ]);
  });
  it('writes Courseworks columns from stored IDs, UNI-only when none are stored', () => {
    const ids = new Map(idsFromExport(exported).map((c) => [c.uni, c]));
    const r = courseworksExport(
      [
        { name: 'Jane Doe', uni: 'AB1234' },
        { name: 'Sam Lee', uni: 'cd5678' },
        { name: 'Kim Ng', uni: 'ef9012' },
      ],
      ids,
      new Map([
        ['ab1234', 8.5],
        ['ef9012', 0],
      ]),
      'Final Project Code Review',
      10,
    );
    expect(r.rows).toEqual([
      ['Student', 'ID', 'SIS User ID', 'SIS Login ID', 'Root Account', 'Section', 'Final Project Code Review'],
      ['Points Possible', '', '', '', '', '', 10],
      ['Doe, Jane', '1', '111', 'ab1234', 'cw', 'ENGI 1006', 8.5],
      ['Kim Ng', '', '', 'ef9012', '', '', 0],
      ['Lee, Sam', '2', '222', 'cd5678', 'cw', 'ENGI 1006', null],
    ]);
    expect(r).toMatchObject({ filled: 2, blank: ['cd5678'], noIds: ['ef9012'] });
    const csv = toCsv(r.rows);
    expect(csv.startsWith('\uFEFFStudent,ID')).toBe(true);
    expect(csv).toContain('"Doe, Jane",1,111,ab1234,cw,ENGI 1006,8.5\r\n');
  });
  it('refuses files that are not a Gradebook export', () => {
    expect(() => idsFromExport(parseCsv('a,b\n1,2\n'))).toThrow(/Courseworks/);
  });

  it('banners ask for the reminder within 24 hours, otherwise the confirmation', () => {
    const now = Date.parse('2026-12-11T17:00:00Z');
    const m = (hours: number, c: number | null, r: number | null) => ({
      starts_at: new Date(now + hours * 3600e3).toISOString(),
      version: 2,
      confirmation_sent_version: c,
      reminder_sent_version: r,
    });
    expect(emailDue(m(48, null, null), now)).toBe('confirmation');
    expect(emailDue(m(48, 1, null), now)).toBe('confirmation'); // ticked for an older time
    expect(emailDue(m(48, 2, null), now)).toBeNull();
    expect(emailDue(m(20, 2, null), now)).toBe('reminder');
    expect(emailDue(m(20, null, 2), now)).toBeNull();
    expect(emailDue(m(-1, null, null), now)).toBeNull(); // already happened
  });
});
