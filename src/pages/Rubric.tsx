import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from 'react-router-dom';
import { useSubject } from '../lib/auth';
import { useRubric } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { maxFor, sortRubric, type RubricItem, type RubricLevel } from '../lib/grading';
import { ConfirmButton, Empty, ErrorMsg, Loading } from '../components/ui';

type DraftItem = Omit<RubricItem, 'max_points' | 'description'> & { max_points: string; description: string };

const toDraft = (item: RubricItem): DraftItem => ({ ...item, max_points: String(item.max_points), description: item.description ?? '' });

function changed(draft: DraftItem[] | null, original: RubricItem[]) {
  if (!draft) return false;
  if (draft.length !== original.length) return true;
  return draft.some((item, index) => {
    const before = original[index];
    return item.id !== before.id || item.title !== before.title || item.description !== (before.description ?? '') ||
      Number(item.max_points) !== Number(before.max_points);
  });
}

/** The full code review instructions (Google Doc). */
const INSTRUCTIONS_URL = 'https://docs.google.com/document/d/1Ymc9LaGW-9BMM0OKcuIUS2iRtiE8bfNWhyd78OBdddw/edit?usp=sharing';

export function RubricPage() {
  const subject = useSubject();
  const q = useRubric();
  const qc = useQueryClient();
  const isAdmin = subject.role === 'admin' && !subject.readOnly;
  const [draft, setDraft] = useState<DraftItem[] | null>(null);
  const [original, setOriginal] = useState<RubricItem[]>([]);
  const [checkingScores, setCheckingScores] = useState(false);
  const [editError, setEditError] = useState<unknown>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const editWarning = useRef<HTMLDialogElement>(null);
  const leaveWarning = useRef<HTMLDialogElement>(null);
  const items = sortRubric(q.data ?? []).filter((item) => item.section === 'code_review');
  const editing = draft !== null;
  const dirty = changed(draft, original);
  const valid = draft?.every((item) => item.title.trim() && Number(item.max_points) > 0) ?? false;
  const blocker = useBlocker(dirty);
  const refresh = () => qc.invalidateQueries({ queryKey: ['rubric'] });

  const save = useMutation({
    mutationFn: async () => {
      if (!draft || !valid) throw new Error('Give every row a title and a positive max points value.');
      const originalById = new Map(original.map((item) => [item.id, item]));
      const rows = draft.flatMap((item, index) => {
        const before = originalById.get(item.id);
        const values = {
          id: item.id,
          section: item.section,
          title: item.title.trim(),
          description: item.description.trim() || null,
          max_points: Number(item.max_points),
          sort: index + 1,
        };
        if (before && before.title === values.title && before.description === values.description &&
          Number(before.max_points) === values.max_points && before.sort === values.sort) return [];
        return [values];
      });
      if (rows.length) must(await supabase.from('rubric_items').upsert(rows, { onConflict: 'id' }));
    },
    onSuccess: async () => {
      await refresh();
      setDraft(null);
      setOriginal([]);
    },
  });

  const beginEditing = () => {
    setOriginal(items);
    setDraft(items.map(toDraft));
    editWarning.current?.close();
  };

  const openEditor = async () => {
    setCheckingScores(true);
    setEditError(null);
    try {
      const scored = must(await supabase.from('scores').select('id').not('points', 'is', null).limit(1));
      if (scored?.length) editWarning.current?.showModal();
      else beginEditing();
    } catch (error) {
      setEditError(error);
    } finally {
      setCheckingScores(false);
    }
  };

  const updateItem = (id: string, patch: Partial<DraftItem>) =>
    setDraft((current) => current?.map((item) => item.id === id ? { ...item, ...patch } : item) ?? null);

  const moveItem = (sourceId: string, targetId: string, after: boolean) => {
    if (!draft) return;
    const ids = draft.map((item) => item.id);
    const from = ids.indexOf(sourceId);
    const target = ids.indexOf(targetId);
    if (from < 0 || target < 0 || from === target) return;
    ids.splice(from, 1);
    const insertAt = target + (after ? 1 : 0) - (from < target + (after ? 1 : 0) ? 1 : 0);
    ids.splice(insertAt, 0, sourceId);
    if (ids.every((id, index) => id === draft[index].id)) return;
    const byId = new Map(draft.map((item) => [item.id, item]));
    setDraft(ids.map((id) => byId.get(id)!));
  };

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    if (blocker.state === 'blocked' && !leaveWarning.current?.open) leaveWarning.current?.showModal();
  }, [blocker.state]);

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorMsg error={q.error} />;
  return (
    <>
      <div className="page-head">
        <h1>Rubric</h1>
      </div>
      <ErrorMsg error={editError} />
      <ErrorMsg error={save.error} />
      <div className="card rubric-notes">
        <a href={INSTRUCTIONS_URL} target="_blank" rel="noopener noreferrer" className="btn primary">
          Open full code review instructions ↗
        </a>
        <ol>
          <li>
            <strong>Demo scores go directly into Gradescope.</strong> Code review scores are entered on this website.
          </li>
          <li>
            <strong>Before each meeting,</strong> add the group’s students to the Gradescope submission if they aren’t already added, and
            skim through the code quickly.
          </li>
        </ol>
      </div>
      <div className="section">
        <div className="spread">
          <h2>Code review (individual)</h2>
          <span className="muted">{maxFor(items, 'code_review')} points</span>
        </div>
        {isAdmin && (
          <div className="row rubric-edit-actions">
            {editing ? (
              <>
                <button type="button" className="primary" disabled={!dirty || !valid || save.isPending} onClick={() => save.mutate()}>
                  {save.isPending ? 'Saving…' : 'Save changes'}
                </button>
                {dirty ? (
                  <ConfirmButton
                    label="Cancel editing"
                    title="Discard rubric changes?"
                    body={<p>Your unsaved edits will be lost.</p>}
                    confirmLabel="Discard changes"
                    danger
                    disabled={save.isPending}
                    onConfirm={() => { setDraft(null); setOriginal([]); }}
                  />
                ) : (
                  <button type="button" disabled={save.isPending} onClick={() => { setDraft(null); setOriginal([]); }}>Cancel editing</button>
                )}
              </>
            ) : (
              <button type="button" disabled={checkingScores} onClick={openEditor}>
                {checkingScores ? 'Checking scores…' : 'Edit'}
              </button>
            )}
          </div>
        )}
        {items.length === 0 && !editing ? (
              <Empty>No items yet.</Empty>
            ) : (
              <div className="table-wrap">
                <table className="rubric-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Description / Instructions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(draft ?? items).map((i) =>
                      editing ? (
                        <EditRow
                          key={i.id}
                          item={i as DraftItem}
                          disabled={save.isPending}
                          onChange={(patch) => updateItem(i.id, patch)}
                          isNew={!original.some((item) => item.id === i.id)}
                          onRemove={() => setDraft((current) => current?.filter((item) => item.id !== i.id) ?? null)}
                          dragging={draggingId === i.id}
                          dropTarget={dropId === i.id}
                          onMoveBy={(delta) => {
                            const index = draft!.findIndex((item) => item.id === i.id);
                            const neighbor = draft![index + delta];
                            if (neighbor) moveItem(i.id, neighbor.id, delta > 0);
                          }}
                          onDragStart={(e) => {
                            if (save.isPending) { e.preventDefault(); return; }
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', i.id);
                            setDraggingId(i.id);
                          }}
                          onDragEnd={() => { setDraggingId(null); setDropId(null); }}
                          onDragOver={(e) => {
                            if (draggingId && draggingId !== i.id) {
                              e.preventDefault();
                              setDropId(i.id);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            const bounds = e.currentTarget.getBoundingClientRect();
                            moveItem(draggingId ?? '', i.id, e.clientY > bounds.top + bounds.height / 2);
                            setDraggingId(null);
                            setDropId(null);
                          }}
                        />
                      ) : (
                        <tr key={i.id}>
                          <th scope="row">{i.title}</th>
                          <td>
                            {i.description && <div className="muted rubric-desc">{i.description}</div>}
                            <Levels item={i} />
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                  {editing && (
                    <tfoot><tr><td colSpan={2} className="rubric-add-cell">
                      <button
                        type="button"
                        className="rubric-add-row"
                        aria-label="Add rubric row"
                        title="Add row"
                        disabled={save.isPending}
                        onClick={() => setDraft((current) => current ? [...current, {
                          id: crypto.randomUUID(), section: 'code_review', title: '', description: '', max_points: '', sort: current.length + 1,
                        }] : null)}
                      >+</button>
                    </td></tr></tfoot>
                  )}
                </table>
              </div>
            )}
      </div>
      <dialog ref={editWarning}>
        <h2>Scores have been entered</h2>
        <p>Editing an item keeps its existing scores associated with that same item. Scored items cannot be deleted, and max points cannot be set below an existing score.</p>
        <div className="row rubric-dialog-actions">
          <button type="button" onClick={() => editWarning.current?.close()}>Cancel</button>
          <button type="button" className="primary" onClick={beginEditing}>Continue editing</button>
        </div>
      </dialog>
      <dialog ref={leaveWarning} onCancel={(event) => { event.preventDefault(); if (blocker.state === 'blocked') blocker.reset(); leaveWarning.current?.close(); }}>
        <h2>Unsaved rubric changes</h2>
        <p>Save your changes before leaving, or discard them.</p>
        <ErrorMsg error={save.error} />
        <div className="row rubric-dialog-actions">
          <button type="button" onClick={() => { if (blocker.state === 'blocked') blocker.reset(); leaveWarning.current?.close(); }}>Keep editing</button>
          <button type="button" className="danger" onClick={() => { if (blocker.state === 'blocked') blocker.proceed(); leaveWarning.current?.close(); }}>Discard changes</button>
          <button type="button" className="primary" disabled={!valid || save.isPending} onClick={async () => {
            try {
              await save.mutateAsync();
              if (blocker.state === 'blocked') blocker.proceed();
              leaveWarning.current?.close();
            } catch { /* Keep the dialog open to show the save error. */ }
          }}>Save changes</button>
        </div>
      </dialog>
    </>
  );
}

function EditRow({ item, disabled, onChange, isNew, onRemove, dragging, dropTarget, onMoveBy, onDragStart, onDragEnd, onDragOver, onDrop }: {
  item: DraftItem;
  disabled: boolean;
  onChange: (patch: Partial<DraftItem>) => void;
  isNew: boolean;
  onRemove: () => void;
  dragging: boolean;
  dropTarget: boolean;
  onMoveBy: (delta: number) => void;
  onDragStart: (event: DragEvent<HTMLTableRowElement>) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLTableRowElement>) => void;
  onDrop: (event: DragEvent<HTMLTableRowElement>) => void;
}) {
  return (
    <tr
      draggable={!disabled}
      className={`${dragging ? 'rubric-dragging' : ''} ${dropTarget ? 'rubric-drop-target' : ''}`}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <td className="rubric-edit-cell">
        <div className="rubric-title-edit">
          <button
            type="button"
            className="rubric-drag-handle"
            disabled={disabled}
            aria-label={`Reorder ${item.title || 'new row'}`}
            title="Drag row to reorder, or use arrow keys"
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                onMoveBy(event.key === 'ArrowUp' ? -1 : 1);
              }
            }}
          >⋮⋮</button>
          <input
            type="text"
            aria-label="Title"
            placeholder="Item title"
            disabled={disabled}
            value={item.title}
            onChange={(event) => onChange({ title: event.target.value })}
          />
        </div>
      </td>
      <td className="rubric-edit-cell">
        <textarea
          aria-label="Description / Instructions"
          placeholder="Description / Instructions"
          disabled={disabled}
          value={item.description}
          onChange={(event) => onChange({ description: event.target.value })}
          rows={item.description.includes('\n') ? 6 : 2}
        />
        <Levels item={item} />
        <label className="rubric-max-label">
          Max points
          <input
            type="number"
            min={0.5}
            step={0.5}
            disabled={disabled}
            value={item.max_points}
            onChange={(event) => onChange({ max_points: event.target.value })}
          />
        </label>
        {isNew && <button type="button" className="rubric-remove-new" disabled={disabled} onClick={onRemove}>Remove new row</button>}
      </td>
    </tr>
  );
}

/** The scoring levels TAs click on the score sheet (set in supabase/rubric.sql). */
function Levels({ item }: { item: { levels?: RubricLevel[] } }) {
  if (!item.levels?.length) return null;
  return (
    <table className="rubric-levels">
      <thead>
        <tr>
          <th className="num">Points</th>
          <th>Level</th>
        </tr>
      </thead>
      <tbody>
        {item.levels.map((l, i) => (
          <tr key={i}>
            <td className="num">
              <strong>{l.points}</strong>
            </td>
            <td>{l.description}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
