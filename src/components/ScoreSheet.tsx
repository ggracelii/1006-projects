import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConfirmButton, Empty, ErrorMsg, Loading, SaveIndicator, StatusTag, type SaveState } from './ui';
import { maxFor, reviewTotal, scoreKey, sortRubric, writtenTotal, type ScoreRow } from '../lib/grading';
import { useRubric, useScoreSheet } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { fmtDateTime } from '../lib/time';
import type { Group, GroupPerson } from '../lib/types';
import type { Subject } from '../lib/auth';

type Local = Map<string, { points: string; comment: string }>;

/** Staff-only score sheet. Students never reach this (and RLS returns nothing for them). */
export function ScoreSheet({ group, people, subject }: { group: Group; people: GroupPerson[]; subject: Subject }) {
  const qc = useQueryClient();
  const rubricQ = useRubric();
  const sheetQ = useScoreSheet(group.id);
  const students = people.filter((p) => p.kind === 'student');
  const items = useMemo(() => sortRubric(rubricQ.data ?? []), [rubricQ.data]);
  const written = items.filter((i) => i.section === 'written_code');
  const review = items.filter((i) => i.section === 'code_review');
  const sheet = sheetQ.data?.sheet ?? null;
  const isAdmin = subject.role === 'admin';
  const editable = !subject.readOnly && (!sheet || sheet.status === 'draft' || isAdmin);

  const [local, setLocal] = useState<Local>(new Map());
  const [comments, setComments] = useState<Map<string, string>>(new Map());
  const [state, setState] = useState<SaveState>('idle');
  const [err, setErr] = useState<string | null>(null);
  const sheetId = useRef<string | null>(null);
  const pending = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const lastSaveError = useRef<Error | null>(null);

  useEffect(() => {
    if (!sheetQ.data) return;
    sheetId.current = sheetQ.data.sheet?.id ?? null;
    if (pending.current > 0) return;
    const m: Local = new Map();
    for (const s of sheetQ.data.scores)
      m.set(scoreKey(s.rubric_item_id, s.student_email), { points: s.points == null ? '' : String(s.points), comment: s.comment ?? '' });
    setLocal(m);
    setComments(new Map(sheetQ.data.comments.map((c) => [c.student_email ?? '', c.body])));
  }, [sheetQ.data]);

  const scoreMap = useMemo(() => {
    const m = new Map<string, ScoreRow>();
    for (const [k, v] of local) {
      const [item, email] = k.split('|');
      const n = v.points === '' ? null : Number(v.points);
      m.set(k, {
        sheet_id: '',
        rubric_item_id: item,
        student_email: email || null,
        points: Number.isFinite(n) ? n : null,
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
    // Blur events can arrive quickly; keep writes and the first sheet creation in order.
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

  const saveScore = (itemId: string, email: string | null) =>
    run(async () => {
      const v = local.get(scoreKey(itemId, email));
      if (!v) return;
      const sid = await ensureSheet();
      const points = v.points === '' ? null : Number(v.points);
      must(
        await supabase
          .from('scores')
          .upsert(
            { sheet_id: sid, rubric_item_id: itemId, student_email: email, points, comment: v.comment || null },
            { onConflict: 'sheet_id,rubric_item_id,student_email' },
          ),
      );
    });

  const saveComment = (email: string | null) =>
    run(async () => {
      const sid = await ensureSheet();
      must(
        await supabase
          .from('sheet_comments')
          .upsert({ sheet_id: sid, student_email: email, body: comments.get(email ?? '') ?? '' }, { onConflict: 'sheet_id,student_email' }),
      );
    });

  const set = (itemId: string, email: string | null, patch: Partial<{ points: string; comment: string }>) => {
    setLocal((prev) => {
      const next = new Map(prev);
      const k = scoreKey(itemId, email);
      next.set(k, { points: '', comment: '', ...prev.get(k), ...patch });
      return next;
    });
  };

  const submit = useMutation({
    mutationFn: async () => {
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

  // Tab moves to the next score box (comments stay reachable by mouse or Shift+Tab).
  const onScoreKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Tab' || e.shiftKey) return;
    const all = [...document.querySelectorAll<HTMLInputElement>('input[data-score]')];
    const i = all.indexOf(e.currentTarget);
    if (i >= 0 && i < all.length - 1) {
      e.preventDefault();
      all[i + 1].focus();
      all[i + 1].select();
    }
  };

  if (rubricQ.isLoading || sheetQ.isLoading) return <Loading />;
  if (rubricQ.error || sheetQ.error) return <ErrorMsg error={rubricQ.error ?? sheetQ.error} />;
  if (items.length === 0) return <Empty>The rubric is empty. A head TA adds items on the Rubric page.</Empty>;

  const invalid = (itemMax: number, v?: string) => {
    if (!v) return false;
    const n = Number(v);
    return !Number.isFinite(n) || n < 0 || n > itemMax;
  };

  const ScoreInput = ({ itemId, email, max, label }: { itemId: string; email: string | null; max: number; label: string }) => {
    const v = local.get(scoreKey(itemId, email));
    const bad = invalid(max, v?.points);
    return (
      <>
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <input
            type="number"
            data-score
            min={0}
            max={max}
            step="0.5"
            inputMode="decimal"
            aria-label={`${label} points (0 to ${max})`}
            aria-invalid={bad}
            value={v?.points ?? ''}
            disabled={!editable}
            onKeyDown={onScoreKey}
            onChange={(e) => set(itemId, email, { points: e.target.value })}
            onBlur={() => !bad && saveScore(itemId, email)}
            style={bad ? { borderColor: 'var(--error)' } : undefined}
          />
          <span className="faint">/ {max}</span>
        </div>
        {bad && <div className="error-text">0–{max}</div>}
        <textarea
          aria-label={`${label} comment`}
          placeholder="Comment"
          value={v?.comment ?? ''}
          disabled={!editable}
          onChange={(e) => set(itemId, email, { comment: e.target.value })}
          onBlur={() => saveScore(itemId, email)}
        />
      </>
    );
  };

  const wTotal = writtenTotal(written, scoreMap);
  const wMax = maxFor(items, 'written_code');
  const rMax = maxFor(items, 'code_review');

  return (
    <div className="stack">
      <div className="spread">
        <div className="row">
          <StatusTag status={sheet?.status ?? 'not_started'} />
          {sheet?.submitted_at && <span className="muted">Submitted {fmtDateTime(sheet.submitted_at)}</span>}
          <SaveIndicator state={state} error={err} />
        </div>
        <div className="row">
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
                <p>
                  Written code {wTotal}/{wMax}; code review{' '}
                  {students.map((s) => `${s.display_name} ${reviewTotal(review, scoreMap, s.email)}/${rMax}`).join(', ')}. After submitting,
                  only a head TA can reopen the sheet.
                </p>
              }
              confirmLabel="Submit scores"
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

      <h3 style={{ marginTop: '1rem' }}>Written code (group)</h3>
      <div className="table-wrap">
        <table className="score-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>{group.name}</th>
            </tr>
          </thead>
          <tbody>
            {written.map((i) => (
              <tr key={i.id}>
                <td style={{ width: '45%' }}>
                  <div className="item-title">{i.title}</div>
                  {i.description && <div className="item-desc">{i.description}</div>}
                </td>
                <td>{ScoreInput({ itemId: i.id, email: null, max: Number(i.max_points), label: i.title })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td>
                {wTotal} / {wMax}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <h3 style={{ marginTop: '1.5rem' }}>Code review (individual)</h3>
      {students.length === 0 ? (
        <Empty>This group has no students.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="score-table">
            <thead>
              <tr>
                <th>Item</th>
                {students.map((s) => (
                  <th key={s.email}>
                    {s.display_name} {s.uni && <span className="mono faint">{s.uni}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {review.map((i) => (
                <tr key={i.id}>
                  <td style={{ minWidth: 200 }}>
                    <div className="item-title">{i.title}</div>
                    {i.description && <div className="item-desc">{i.description}</div>}
                  </td>
                  {students.map((s) => (
                    <td key={s.email}>
                      {ScoreInput({ itemId: i.id, email: s.email, max: Number(i.max_points), label: `${i.title}, ${s.display_name}` })}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                {students.map((s) => (
                  <td key={s.email}>
                    {reviewTotal(review, scoreMap, s.email)} / {rMax}
                    <div className="faint" style={{ fontWeight: 400, fontSize: '0.8rem' }}>
                      Overall {wTotal + reviewTotal(review, scoreMap, s.email)} / {wMax + rMax}
                    </div>
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <h3 style={{ marginTop: '1.5rem' }}>Overall comments</h3>
      <div className="inline-fields" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
        {[{ key: '', label: `Group (${group.name})` }, ...students.map((s) => ({ key: s.email, label: s.display_name }))].map((c) => (
          <div className="field" key={c.key}>
            <label htmlFor={`oc-${c.key}`}>{c.label}</label>
            <textarea
              id={`oc-${c.key}`}
              value={comments.get(c.key) ?? ''}
              disabled={!editable}
              onChange={(e) => setComments((prev) => new Map(prev).set(c.key, e.target.value))}
              onBlur={() => saveComment(c.key || null)}
            />
          </div>
        ))}
      </div>
      <p className="faint" style={{ fontSize: '0.8rem' }}>
        Students never see scores or grading comments.
      </p>
    </div>
  );
}
