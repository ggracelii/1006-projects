import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConfirmButton, Empty, ErrorMsg, Loading, SaveIndicator, StatusTag, type SaveState } from './ui';
import {
  REVIEW_INSTRUCTIONS,
  adjNumber,
  entryProblem,
  fmtPts,
  maxFor,
  reviewTotal,
  scoreKey,
  sortRubric,
  writtenTotal,
  type RubricItem,
  type ScoreEntry as Entry,
  type ScoreRow,
} from '../lib/grading';
import { useRubric, useScoreSheet } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { fmtDateTime } from '../lib/time';
import type { Group, GroupPerson } from '../lib/types';
import type { Subject } from '../lib/auth';

type Local = Map<string, Entry>;
const BLANK: Entry = { points: null, adjustment: '', comment: '' };
/** Typing in a comment or adjustment box saves this long after the last keystroke (and on leaving the box). */
const TYPING_SAVE_MS = 800;

/**
 * Staff-only score sheet, laid out like Gradescope: one student at a time, each question shows its scoring
 * levels (click one, or focus the question and press its number), a point adjustment and a comment.
 * Students never reach this (and RLS returns nothing for them).
 */
export function ScoreSheet({ group, people, subject }: { group: Group; people: GroupPerson[]; subject: Subject }) {
  const qc = useQueryClient();
  const rubricQ = useRubric();
  const sheetQ = useScoreSheet(group.id);
  const students = people.filter((p) => p.kind === 'student');
  const items = useMemo(() => sortRubric(rubricQ.data ?? []), [rubricQ.data]);
  const written = items.filter((i) => i.section === 'written_code');
  const review = items.filter((i) => i.section === 'code_review');
  const sheet = sheetQ.data?.sheet ?? null;
  const noShows = useMemo(() => new Set(sheet?.no_shows ?? []), [sheet?.no_shows]);
  const isAdmin = subject.role === 'admin';
  const editable = !subject.readOnly && (!sheet || sheet.status === 'draft' || isAdmin);

  const [local, setLocal] = useState<Local>(new Map());
  const localRef = useRef<Local>(new Map());
  const [comments, setComments] = useState<Map<string, string>>(new Map());
  const commentsRef = useRef<Map<string, string>>(new Map());
  const [who, setWho] = useState<string>(students[0]?.email ?? '');
  const [state, setState] = useState<SaveState>('idle');
  const [err, setErr] = useState<string | null>(null);
  /** Save status of each question / overall comment touched this visit, by key. */
  const [status, setStatus] = useState<Map<string, ItemStatus>>(new Map());
  const mark = (key: string, st: ItemStatus) => setStatus((prev) => new Map(prev).set(key, st));
  const sheetId = useRef<string | null>(null);
  const pending = useRef(0);
  const timers = useRef(new Map<string, { id: number; flush: () => void }>());
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const lastSaveError = useRef<Error | null>(null);

  const commitLocal = (next: Local) => {
    localRef.current = next;
    setLocal(next);
  };
  const commitComments = (next: Map<string, string>) => {
    commentsRef.current = next;
    setComments(next);
  };

  // Load from the server, but never over something still being typed or saved.
  useEffect(() => {
    if (!sheetQ.data) return;
    sheetId.current = sheetQ.data.sheet?.id ?? null;
    if (pending.current > 0 || timers.current.size > 0) return;
    const m: Local = new Map();
    for (const s of sheetQ.data.scores)
      m.set(scoreKey(s.rubric_item_id, s.student_email), {
        points: s.points == null ? null : Number(s.points),
        adjustment: Number(s.adjustment ?? 0) === 0 ? '' : fmtPts(Number(s.adjustment)),
        comment: s.comment ?? '',
      });
    commitLocal(m);
    commitComments(new Map(sheetQ.data.comments.map((c) => [c.student_email ?? '', c.body])));
  }, [sheetQ.data]);

  // Leaving the page: save anything typed but not yet saved, and warn while saves are in flight.
  useEffect(() => {
    const t = timers.current;
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current > 0 || t.size > 0) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      for (const { id, flush } of [...t.values()]) {
        clearTimeout(id);
        flush();
      }
      t.clear();
    };
  }, []);

  const scoreMap = useMemo(() => {
    const m = new Map<string, ScoreRow>();
    for (const [k, v] of local) {
      const [item, email] = k.split('|');
      const adj = adjNumber(v);
      m.set(k, {
        sheet_id: '',
        rubric_item_id: item,
        student_email: email || null,
        points: v.points,
        adjustment: Number.isFinite(adj) ? adj : 0,
        comment: v.comment,
      });
    }
    return m;
  }, [local]);

  const ensureSheet = async () => {
    if (sheetId.current) return sheetId.current;
    const ins = await supabase.from('score_sheets').insert({ group_id: group.id }).select('id').single();
    if (ins.error) {
      // Someone else may have created it meanwhile.
      const ex = must(await supabase.from('score_sheets').select('id').eq('group_id', group.id).single()) as { id: string };
      sheetId.current = ex.id;
    } else sheetId.current = ins.data.id;
    return sheetId.current!;
  };

  const run = (fn: () => Promise<void>) => {
    if (pending.current === 0) lastSaveError.current = null;
    pending.current++;
    setState('saving');
    // Keep writes, and the first sheet creation, in order.
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        await fn();
      } catch (e) {
        lastSaveError.current = e instanceof Error ? e : new Error(String(e));
      } finally {
        pending.current--;
        if (pending.current === 0) {
          const error = lastSaveError.current;
          setState(error ? 'error' : 'saved');
          setErr(error?.message ?? null);
          qc.invalidateQueries({ queryKey: ['sheet', group.id] });
          qc.invalidateQueries({ queryKey: ['overview'] });
        }
      }
    });
  };

  const cancelTimer = (key: string) => {
    const t = timers.current.get(key);
    if (t) clearTimeout(t.id);
    timers.current.delete(key);
  };
  const later = (key: string, flush: () => void) => {
    cancelTimer(key);
    mark(key, { kind: 'typing' });
    const id = window.setTimeout(() => {
      timers.current.delete(key);
      flush();
    }, TYPING_SAVE_MS);
    timers.current.set(key, { id, flush });
  };

  /** Save the current local state of one question (skipped while its adjustment is invalid). */
  const saveScore = (item: RubricItem, email: string | null) => {
    const key = scoreKey(item.id, email);
    cancelTimer(key);
    const e = localRef.current.get(key);
    if (!e) return;
    const problem = entryProblem(e, Number(item.max_points));
    if (problem) return mark(key, { kind: 'error', message: problem });
    mark(key, { kind: 'saving' });
    run(async () => {
      const sid = await ensureSheet();
      await tracked(key, async () =>
        must(
          await supabase.from('scores').upsert(
            {
              sheet_id: sid,
              rubric_item_id: item.id,
              student_email: email,
              points: e.points,
              adjustment: e.points == null ? 0 : adjNumber(e),
              comment: e.comment || null,
            },
            { onConflict: 'sheet_id,rubric_item_id,student_email' },
          ),
        ),
      );
    });
  };

  /** Runs one save and records how it went for that question's status. */
  const tracked = async (key: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      // A newer keystroke may have started typing again meanwhile; don't claim it's saved.
      if (!timers.current.has(key)) mark(key, { kind: 'saved', at: new Date() });
    } catch (e) {
      mark(key, { kind: 'error', message: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  };

  const edit = (item: RubricItem, email: string | null, patch: Partial<Entry>) => {
    const key = scoreKey(item.id, email);
    const next = new Map(localRef.current);
    next.set(key, { ...BLANK, ...localRef.current.get(key), ...patch });
    commitLocal(next);
  };

  const pick = (item: RubricItem, email: string | null, points: number | null, toggle: boolean) => {
    const cur = localRef.current.get(scoreKey(item.id, email)) ?? BLANK;
    const nextPoints = toggle && cur.points === points ? null : points;
    // Keep the adjustment if it still fits the new level; otherwise drop it.
    const keepAdj = nextPoints != null && !entryProblem({ ...cur, points: nextPoints }, Number(item.max_points));
    edit(item, email, { points: nextPoints, adjustment: keepAdj ? cur.adjustment : '' });
    saveScore(item, email);
  };

  const saveComment = (email: string | null) => {
    const key = `comment|${email ?? ''}`;
    cancelTimer(key);
    const body = commentsRef.current.get(email ?? '') ?? '';
    mark(key, { kind: 'saving' });
    run(async () => {
      const sid = await ensureSheet();
      await tracked(key, async () =>
        must(
          await supabase
            .from('sheet_comments')
            .upsert({ sheet_id: sid, student_email: email, body }, { onConflict: 'sheet_id,student_email' }),
        ),
      );
    });
  };

  /** RPCs that change the sheet itself: wait for queued saves first, then reload. */
  const sheetRpc = async (fn: 'set_no_show' | 'set_sheet_incomplete', args: Record<string, unknown>) => {
    for (const { id, flush } of [...timers.current.values()]) {
      clearTimeout(id);
      flush();
    }
    timers.current.clear();
    await saveQueue.current;
    must(await supabase.rpc(fn, args));
    await qc.invalidateQueries({ queryKey: ['sheet', group.id] });
    qc.invalidateQueries({ queryKey: ['overview'] });
  };

  const submit = useMutation({
    mutationFn: async () => {
      for (const { id, flush } of [...timers.current.values()]) {
        clearTimeout(id);
        flush();
      }
      timers.current.clear();
      await saveQueue.current;
      if (lastSaveError.current) throw lastSaveError.current;
      await ensureSheet();
      must(await supabase.rpc('submit_score_sheet', { gid: group.id }));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sheet', group.id] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
  const reopen = useMutation({
    mutationFn: async () => must(await supabase.rpc('reopen_score_sheet', { gid: group.id })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sheet', group.id] }),
  });

  if (rubricQ.isLoading || sheetQ.isLoading) return <Loading />;
  if (rubricQ.error || sheetQ.error) return <ErrorMsg error={rubricQ.error ?? sheetQ.error} />;
  if (items.length === 0) return <Empty>The rubric is empty. A head TA adds items on the Rubric page.</Empty>;

  const wTotal = writtenTotal(written, scoreMap);
  const wMax = maxFor(items, 'written_code');
  const rMax = maxFor(items, 'code_review');
  const blank = (email: string | null, list: RubricItem[]) => list.filter((i) => local.get(scoreKey(i.id, email))?.points == null).length;
  /** Blank questions for a student; a no-show has none (their scores are 0). */
  const studentBlanks = (email: string) => (noShows.has(email.toLowerCase()) ? 0 : blank(email, review));
  const writtenBlanks = blank(null, written);
  const blanks = writtenBlanks + students.reduce((t, s) => t + studentBlanks(s.email), 0);
  // Every question needs a score for every student (or a no-show) before submitting, unless the review
  // is marked incomplete. The database checks the same rule.
  const mustFill = blanks > 0 && !sheet?.incomplete;

  const tabs = [
    ...students.map((s, i) => ({ key: s.email, label: `${i + 1}. ${s.display_name}`, person: s })),
    ...(written.length > 0 ? [{ key: '', label: 'Written code (group)', person: null }] : []),
  ];
  const current = tabs.find((t) => t.key === who) ?? tabs[0];
  const person = current?.person ?? null;
  const personNoShow = !!person && noShows.has(person.email.toLowerCase());

  const card = (item: RubricItem, email: string | null, locked: boolean) => {
    const key = scoreKey(item.id, email);
    return (
      <QuestionCard
        key={key}
        item={item}
        entry={local.get(key) ?? BLANK}
        status={status.get(key)}
        disabled={!editable || locked}
        commentDisabled={!editable}
        onPick={(p) => pick(item, email, p, true)}
        onPoints={(p) => pick(item, email, p, false)}
        onAdjust={(v) => {
          edit(item, email, { adjustment: v });
          later(key, () => saveScore(item, email));
        }}
        onComment={(v) => {
          edit(item, email, { comment: v });
          later(key, () => saveScore(item, email));
        }}
        onLeave={() => saveScore(item, email)}
      />
    );
  };

  const overallComment = (email: string | null, label: string) => {
    const k = email ?? '';
    return (
      <div className="field">
        <label htmlFor={`oc-${k}`} className="spread">
          <span>{label}</span>
          <StatusText status={status.get(`comment|${k}`)} />
        </label>
        <textarea
          id={`oc-${k}`}
          value={comments.get(k) ?? ''}
          disabled={!editable}
          onChange={(e) => {
            commitComments(new Map(commentsRef.current).set(k, e.target.value));
            later(`comment|${k}`, () => saveComment(email));
          }}
          onBlur={() => saveComment(email)}
        />
      </div>
    );
  };

  const typing = [...status.values()].some((st) => st.kind === 'typing');
  const pill =
    state === 'error'
      ? { cls: 'error', text: `Not saved${err ? `: ${err}` : ''}` }
      : state === 'saving'
        ? { cls: '', text: 'Saving…' }
        : typing
          ? { cls: '', text: 'Unsaved changes…' }
          : state === 'saved'
            ? { cls: 'ok', text: '✓ All scores saved' }
            : null;

  return (
    <div className="stack">
      {pill && (
        <div className={`gs-pill ${pill.cls}`} role="status" aria-live="polite">
          {pill.text}
        </div>
      )}
      <div className="spread">
        <div className="row">
          <StatusTag status={sheet?.status ?? 'not_started'} />
          {sheet?.incomplete && <span className="tag warn">Incomplete</span>}
          {sheet?.submitted_at && <span className="muted">Submitted {fmtDateTime(sheet.submitted_at)}</span>}
          <SaveIndicator state={state} error={err} />
        </div>
        <div className="row">
          {editable && !sheet?.incomplete && (
            <ConfirmButton
              label="Mark review incomplete"
              title="Mark the whole review incomplete?"
              body={
                <p>
                  Use this if the demo wasn't finished in time. Scores you've entered are kept; the sheet and the score export are flagged{' '}
                  <strong>Incomplete</strong> for the head TAs. You can undo this.
                </p>
              }
              confirmLabel="Mark incomplete"
              onConfirm={() => sheetRpc('set_sheet_incomplete', { gid: group.id, value: true })}
            />
          )}
          {sheet?.status === 'submitted' && isAdmin && !subject.readOnly && (
            <ConfirmButton
              label="Reopen sheet"
              title="Reopen this score sheet?"
              body={<p>The TA for {group.name} will be able to edit scores again. This is logged.</p>}
              confirmLabel="Reopen"
              onConfirm={() => reopen.mutateAsync()}
            />
          )}
          {(!sheet || sheet.status === 'draft') && !subject.readOnly && (
            <ConfirmButton
              label="Submit scores"
              className="primary"
              title={`Submit scores for ${group.name}?`}
              body={
                <>
                  <ul>
                    {written.length > 0 && (
                      <li>
                        Written code: {fmtPts(wTotal)} / {wMax}
                        {writtenBlanks > 0 && <BlankNote n={writtenBlanks} />}
                      </li>
                    )}
                    {students.map((s) => (
                      <li key={s.email}>
                        {s.display_name}: {fmtPts(reviewTotal(review, scoreMap, s.email))} / {rMax}
                        {noShows.has(s.email.toLowerCase()) && ' (no show)'}
                        {studentBlanks(s.email) > 0 && <BlankNote n={studentBlanks(s.email)} />}
                      </li>
                    ))}
                  </ul>
                  {sheet?.incomplete && (
                    <p>
                      This review is marked incomplete
                      {blanks > 0 && `, so it can be submitted with ${blanks} blank question${blanks === 1 ? '' : 's'}`}.
                    </p>
                  )}
                  {mustFill ? (
                    <p className="error-text">
                      Can't submit yet: {blanks} question{blanks === 1 ? ' is' : 's are'} still blank. Give every student a score for every
                      question, or mark the student no show.
                    </p>
                  ) : (
                    <p>After submitting, only a head TA can reopen the sheet.</p>
                  )}
                </>
              }
              confirmLabel="Submit scores"
              confirmDisabled={mustFill}
              disabled={state === 'saving' || state === 'error'}
              onConfirm={() => submit.mutateAsync()}
            />
          )}
        </div>
      </div>
      <ErrorMsg error={submit.error ?? reopen.error} />
      {sheet?.status === 'submitted' && !isAdmin && (
        <p className="muted">Submitted. Ask a head TA to reopen it if something needs to change.</p>
      )}
      {sheet?.incomplete && (
        <div className="banner amber spread">
          <span>Review marked incomplete: the demo wasn't finished in time. Scores entered so far are kept.</span>
          {editable && (
            <ConfirmButton
              label="Undo incomplete"
              title="Undo incomplete?"
              body={<p>The review will no longer be flagged as incomplete.</p>}
              confirmLabel="Undo incomplete"
              onConfirm={() => sheetRpc('set_sheet_incomplete', { gid: group.id, value: false })}
            />
          )}
        </div>
      )}

      {review.length > 0 && (
        <details className="gs-instr card">
          <summary>Code review instructions</summary>
          <ul>
            {REVIEW_INSTRUCTIONS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </details>
      )}

      {tabs.length === 0 ? (
        <Empty>This group has no students.</Empty>
      ) : (
        <>
          <div className="gs-tabs" role="tablist">
            {tabs.map((t) => {
              const total =
                t.person === null ? `${fmtPts(wTotal)} / ${wMax}` : `${fmtPts(reviewTotal(review, scoreMap, t.person.email))} / ${rMax}`;
              const left = t.person === null ? blank(null, written) : blank(t.person.email, review);
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={t.key === current.key}
                  className={t.key === current.key ? 'active' : undefined}
                  onClick={() => setWho(t.key)}
                >
                  <span>{t.label}</span>
                  <span className="gs-tab-score">
                    {t.person && noShows.has(t.person.email.toLowerCase()) ? 'No show' : left === 0 ? `✓ ${total}` : total}
                  </span>
                </button>
              );
            })}
          </div>

          {person ? (
            <div className="stack">
              <div className="spread">
                <div className="row">
                  <h3 style={{ margin: 0 }}>{person.display_name}</h3>
                  {person.uni && <span className="mono faint">{person.uni}</span>}
                  {personNoShow && <span className="tag error">No show</span>}
                </div>
                <div className="row">
                  <strong>
                    Code review {fmtPts(reviewTotal(review, scoreMap, person.email))} / {rMax}
                  </strong>
                  {written.length > 0 && (
                    <span className="faint">
                      Overall {fmtPts(wTotal + reviewTotal(review, scoreMap, person.email))} / {wMax + rMax}
                    </span>
                  )}
                  {editable &&
                    (personNoShow ? (
                      <ConfirmButton
                        label="Undo no show"
                        title={`Undo no show for ${person.display_name}?`}
                        body={<p>Their code review questions go back to blank so you can grade them.</p>}
                        confirmLabel="Undo no show"
                        onConfirm={() => sheetRpc('set_no_show', { gid: group.id, student: person.email, value: false })}
                      />
                    ) : (
                      <ConfirmButton
                        label="Mark no show"
                        danger
                        title={`Mark ${person.display_name} as a no-show?`}
                        body={
                          <p>
                            All of {person.display_name}'s code review questions become 0 and lock. Comments are kept. You can undo this
                            while the sheet is a draft.
                          </p>
                        }
                        confirmLabel="Mark no show"
                        onConfirm={() => sheetRpc('set_no_show', { gid: group.id, student: person.email, value: true })}
                      />
                    ))}
                </div>
              </div>
              {review.map((i) => card(i, person.email, personNoShow))}
              {overallComment(person.email, `Overall comment for ${person.display_name}`)}
            </div>
          ) : (
            <div className="stack">
              <div className="spread">
                <h3 style={{ margin: 0 }}>Written code (group)</h3>
                <strong>
                  {fmtPts(wTotal)} / {wMax}
                </strong>
              </div>
              {written.map((i) => card(i, null, false))}
            </div>
          )}
          {editable && (
            <p className="faint" style={{ fontSize: '0.8rem', margin: 0 }}>
              Tip: click a question, then press 1–9 to pick a level. Saves automatically.
            </p>
          )}
        </>
      )}

      <h3 style={{ marginTop: '1rem' }}>Overall comments</h3>
      {overallComment(null, `Group (${group.name})`)}
      <p className="faint" style={{ fontSize: '0.8rem' }}>
        Students never see scores or grading comments.
      </p>
    </div>
  );
}

/** One Gradescope-style question: levels to click, a point adjustment and a comment. */
function QuestionCard({
  item,
  entry,
  status,
  disabled,
  commentDisabled,
  onPick,
  onPoints,
  onAdjust,
  onComment,
  onLeave,
}: {
  item: RubricItem;
  entry: Entry;
  status?: ItemStatus;
  /** Scores locked (no-show, submitted, read-only). */
  disabled: boolean;
  /** Comments stay open for a no-show; only read-only / submitted locks them. */
  commentDisabled: boolean;
  /** Click a level: picks it, or clears it if it was already picked. */
  onPick: (points: number) => void;
  /** Typed points, for items without levels. */
  onPoints: (points: number | null) => void;
  onAdjust: (v: string) => void;
  onComment: (v: string) => void;
  onLeave: () => void;
}) {
  const max = Number(item.max_points);
  const levels = item.levels ?? [];
  const problem = entryProblem(entry, max);
  const adj = adjNumber(entry);
  const score = entry.points == null ? null : entry.points + (Number.isFinite(adj) ? adj : 0);

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (disabled || (e.target as HTMLElement).closest('input, textarea, summary')) return;
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= levels.length) {
      e.preventDefault();
      onPick(levels[n - 1].points);
    }
  };

  return (
    <section className="gs-q" tabIndex={0} aria-label={item.title} onKeyDown={onKey}>
      <div className="gs-q-head">
        <h4>{item.title}</h4>
        <span className="row" style={{ gap: '0.75rem', flexWrap: 'nowrap' }}>
          <StatusText status={problem ? { kind: 'error', message: 'fix the adjustment' } : status} />
          <span className={score == null ? 'gs-score empty' : 'gs-score'}>
            {score == null ? '–' : fmtPts(score)} / {fmtPts(max)}
          </span>
        </span>
      </div>
      {item.description && (
        <details className="gs-instr">
          <summary>How to ask and grade this</summary>
          <div style={{ whiteSpace: 'pre-wrap' }}>{item.description}</div>
        </details>
      )}
      {levels.length > 0 ? (
        <div className="gs-levels" role="radiogroup" aria-label={`${item.title} level`}>
          {levels.map((l, i) => {
            const selected = entry.points === Number(l.points);
            return (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={selected}
                className={selected ? 'gs-level selected' : 'gs-level'}
                disabled={disabled}
                onClick={() => onPick(Number(l.points))}
              >
                <span className="gs-key">{i + 1}</span>
                <span className="gs-pts">{fmtPts(Number(l.points))}</span>
                <span className="gs-desc">{l.description}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="row">
          <label>
            Points{' '}
            <input
              type="number"
              min={0}
              max={max}
              step="0.5"
              value={entry.points ?? ''}
              disabled={disabled}
              onChange={(e) => onPoints(e.target.value === '' ? null : Number(e.target.value))}
            />
          </label>
        </div>
      )}
      <div className="gs-adjust">
        <label>
          Point adjustment{' '}
          <AdjustInput
            value={entry.adjustment}
            invalid={!!problem}
            disabled={disabled || entry.points == null}
            onChange={onAdjust}
            onBlur={onLeave}
          />
        </label>
        <span className="faint">e.g. +0.5 to give half a point back. Click the sign (or type −) to take points off.</span>
        {problem && <span className="error-text">{problem}</span>}
      </div>
      <textarea
        aria-label={`${item.title} comment`}
        placeholder="Comment on this question"
        value={entry.comment}
        disabled={commentDisabled}
        onChange={(e) => onComment(e.target.value)}
        onBlur={onLeave}
      />
    </section>
  );
}

/**
 * Point adjustment: a sign button (green + by default, red − to take points off) and the amount.
 * `value` is the signed text the score sheet stores, e.g. "0.5" or "-1".
 */
function AdjustInput({
  value,
  invalid,
  disabled,
  onChange,
  onBlur,
}: {
  value: string;
  invalid: boolean;
  disabled: boolean;
  onChange: (v: string) => void;
  onBlur: () => void;
}) {
  const stored = value.trim();
  // The sign is remembered while the box is empty, so picking − first and then typing works.
  const [negEmpty, setNegEmpty] = useState(false);
  const neg = stored === '' ? negEmpty : stored.startsWith('-');
  const amount = stored.replace(/^[-+]/, '');
  const emit = (n: boolean, amt: string) => {
    if (amt === '') setNegEmpty(n);
    onChange(amt === '' ? '' : (n ? '-' : '') + amt);
  };
  const tone = neg ? 'var(--error)' : 'var(--ok)';
  return (
    <span className="gs-adj-box">
      <button
        type="button"
        className={`gs-sign ${neg ? 'neg' : 'pos'}`}
        disabled={disabled}
        onClick={() => emit(!neg, amount)}
        onBlur={onBlur}
        aria-label={neg ? 'Taking points off (click to add instead)' : 'Adding points (click to take off instead)'}
        title={neg ? 'Taking points off: click to add instead' : 'Adding points: click to take off instead'}
      >
        {neg ? '−' : '+'}
      </button>
      <input
        type="text"
        inputMode="decimal"
        placeholder="0"
        aria-label="Adjustment amount"
        aria-invalid={invalid}
        value={amount}
        disabled={disabled}
        onChange={(e) => {
          const t = e.target.value.replace(/\s/g, '').replace(/−/g, '-');
          if (t.startsWith('-')) emit(true, t.slice(1));
          else if (t.startsWith('+')) emit(false, t.slice(1));
          else emit(neg, t);
        }}
        onBlur={onBlur}
        style={{ color: amount ? tone : undefined, borderColor: invalid ? 'var(--error)' : amount ? tone : undefined }}
      />
    </span>
  );
}

type ItemStatus = { kind: 'typing' } | { kind: 'saving' } | { kind: 'saved'; at: Date } | { kind: 'error'; message: string };

const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** "✓ Saved 2:14:05 PM" / "Saving…" / "Not saved: …" next to a question or comment. */
function BlankNote({ n }: { n: number }) {
  return <span className="error-text"> · {n} blank</span>;
}

function StatusText({ status }: { status?: ItemStatus }) {
  if (!status) return null;
  if (status.kind === 'typing') return <span className="gs-status muted">Unsaved changes…</span>;
  if (status.kind === 'saving') return <span className="gs-status muted">Saving…</span>;
  if (status.kind === 'saved')
    return (
      <span className="gs-status ok-text" role="status">
        ✓ Saved {clock.format(status.at)}
      </span>
    );
  return (
    <span className="gs-status error-text" role="alert">
      Not saved: {status.message}
    </span>
  );
}
