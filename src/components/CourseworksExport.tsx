import { useRef, useState } from 'react';
import { courseworksFromHub, courseworksImport, parseCsv, toCsv, type CourseworksResult } from '../lib/courseworks';
import { maxFor, reviewTotal, scoreKey, writtenTotal, type RubricItem, type ScoreRow } from '../lib/grading';
import { isTestGroup, isTestStudent } from '../lib/groups';
import { fetchAll } from '../lib/supabase';
import { ErrorMsg } from './ui';

const COLUMN = 'Final Project Code Review';

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** UNI (lowercase) -> total score, for students whose group's score sheet is submitted. */
async function submittedScores() {
  const [roster, members, groups, sheets, scores, rubric] = await Promise.all([
    fetchAll<{ email: string; uni: string; role: string; legal_name: string }>('roster', 'email,uni,role,legal_name'),
    fetchAll<{ group_id: string; email: string }>('group_members'),
    fetchAll<{ id: string; name: string }>('groups', 'id,name'),
    fetchAll<{ id: string; group_id: string; status: string; incomplete: boolean }>('score_sheets', 'id,group_id,status,incomplete'),
    fetchAll<ScoreRow>('scores'),
    fetchAll<RubricItem>('rubric_items'),
  ]);
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const groupOf = new Map(members.map((m) => [m.email, m.group_id]));
  const sheetOf = new Map(sheets.map((s) => [s.group_id, s]));
  const bySheet = new Map<string, Map<string, ScoreRow>>();
  for (const s of scores) {
    const m = bySheet.get(s.sheet_id) ?? new Map<string, ScoreRow>();
    m.set(scoreKey(s.rubric_item_id, s.student_email), s);
    bySheet.set(s.sheet_id, m);
  }
  const totals = new Map<string, number>();
  const hubUnis = new Set<string>();
  const students: { name: string; uni: string }[] = [];
  const incomplete: string[] = [];
  for (const r of roster) {
    if (r.role !== 'student' || !r.uni || isTestStudent(r.uni)) continue;
    const gid = groupOf.get(r.email);
    if (gid && isTestGroup(groupName.get(gid) ?? '')) continue;
    const uni = r.uni.trim().toLowerCase();
    hubUnis.add(uni);
    students.push({ name: r.legal_name, uni });
    const sheet = gid ? sheetOf.get(gid) : undefined;
    if (sheet?.status !== 'submitted') continue;
    const m = bySheet.get(sheet.id) ?? new Map<string, ScoreRow>();
    totals.set(uni, Math.round((writtenTotal(rubric, m) + reviewTotal(rubric, m, r.email)) * 100) / 100);
    if (sheet.incomplete) incomplete.push(uni);
  }
  return { totals, hubUnis, students, incomplete: incomplete.sort(), max: maxFor(rubric, 'written_code') + maxFor(rubric, 'code_review') };
}

/**
 * Dashboard button: downloads a CSV to import into Courseworks with one new column, "Final Project Code
 * Review", filled from submitted score sheets (students matched by UNI). Fallback: build the same file
 * from a Courseworks Gradebook export, which carries Canvas's own student IDs. Returns the button and the
 * result panel separately so the page can place them.
 */
export function useCourseworksExport() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [result, setResult] = useState<(CourseworksResult & { incomplete: string[]; max: number; file: string }) | null>(null);

  const run = async (file: File | null) => {
    setBusy(true);
    setErr(null);
    setResult(null);
    try {
      const exported = file ? parseCsv(await file.text()) : null;
      const { totals, hubUnis, students, incomplete, max } = await submittedScores();
      const r = exported ? courseworksImport(exported, totals, hubUnis, COLUMN, max) : courseworksFromHub(students, totals, COLUMN, max);
      const name = `engi1006-scores-for-courseworks-${new Date().toISOString().slice(0, 10)}.csv`;
      download(name, toCsv(r.rows));
      setResult({ ...r, incomplete: incomplete.filter((u) => totals.has(u)), max, file: name });
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const list = (unis: string[]) => <span className="mono">{unis.join(', ')}</span>;

  const button = (
    <>
      <button type="button" onClick={() => run(null)} disabled={busy}>
        {busy ? 'Building…' : 'Export for Courseworks (.csv)'}
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) run(f);
        }}
      />
    </>
  );
  const panel = (err != null || result) && (
    <div className="card stack" style={{ marginBottom: '1rem' }}>
      <ErrorMsg error={err} />
      {result && (
        <>
          <p style={{ margin: 0 }}>
            Downloaded <strong>{result.file}</strong>: {result.filled} student{result.filled === 1 ? '' : 's'} scored out of {result.max},
            in a new column “{COLUMN}”.
          </p>
          {result.blank.length > 0 && (
            <details className="muted">
              <summary>Left blank, no submitted score sheet yet ({result.blank.length})</summary>
              {list(result.blank)}
            </details>
          )}
          {result.incomplete.length > 0 && (
            <p className="banner amber" style={{ margin: 0 }}>
              Scored, but the review was marked incomplete ({result.incomplete.length}): {list(result.incomplete)}
            </p>
          )}
          {result.notOnHub.length > 0 && (
            <details className="muted">
              <summary>In Courseworks but not on the hub, left blank ({result.notOnHub.length})</summary>
              {list(result.notOnHub)}
            </details>
          )}
          {result.notInCourseworks.length > 0 && (
            <p className="banner amber" style={{ margin: 0 }}>
              Have a score but aren’t in this Courseworks file, so they’re missing from the import ({result.notInCourseworks.length}):{' '}
              {list(result.notInCourseworks)}
            </p>
          )}
          <p className="faint" style={{ margin: 0, fontSize: '0.85rem' }}>
            In Courseworks: Grades → Import → choose this file → Upload Data. For “{COLUMN}” pick “A new assignment” with {result.max}{' '}
            points possible, then review the changes and Save.
          </p>
          <p className="faint" style={{ margin: 0, fontSize: '0.85rem' }}>
            If Courseworks doesn’t recognise some students, export the Gradebook from Courseworks (Grades → Export) and{' '}
            <button type="button" className="link" onClick={() => input.current?.click()} disabled={busy}>
              build the file from that export
            </button>{' '}
            instead; it uses Courseworks’ own student IDs.
          </p>
        </>
      )}
    </div>
  );
  return { button, panel };
}
