import { useState, type DragEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSubject } from '../lib/auth';
import { useRubric, useSettings } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { maxFor, sortRubric, type RubricItem } from '../lib/grading';
import { ConfirmButton, Empty, ErrorMsg, Loading } from '../components/ui';

const SECTIONS: { key: RubricItem['section']; label: string }[] = [
  { key: 'code_review', label: 'Code review (individual)' },
];

/** The full code review instructions (Google Doc). */
const INSTRUCTIONS_URL = 'https://docs.google.com/document/d/1Ymc9LaGW-9BMM0OKcuIUS2iRtiE8bfNWhyd78OBdddw/edit?usp=sharing';

export function RubricPage() {
  const subject = useSubject();
  const q = useRubric();
  const settings = useSettings();
  const qc = useQueryClient();
  const isAdmin = subject.role === 'admin' && !subject.readOnly;
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const items = sortRubric(q.data ?? []);
  const unlocked = settings.data?.rubric_unlocked ?? false;
  const refresh = () => qc.invalidateQueries({ queryKey: ['rubric'] });

  const setUnlocked = useMutation({
    mutationFn: async (v: boolean) => must(await supabase.from('settings').update({ rubric_unlocked: v }).eq('id', true)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
  const reorder = useMutation({
    mutationFn: async (ids: string[]) => {
      await Promise.all(ids.map(async (id, index) => must(await supabase.from('rubric_items').update({ sort: index + 1 }).eq('id', id))));
    },
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: ['rubric'] });
      const previous = qc.getQueryData<RubricItem[]>(['rubric']);
      qc.setQueryData<RubricItem[]>(['rubric'], (current) =>
        current?.map((item) => {
          const index = ids.indexOf(item.id);
          return index < 0 ? item : { ...item, sort: index + 1 };
        }),
      );
      return { previous };
    },
    onError: (_error, _ids, context) => qc.setQueryData(['rubric'], context?.previous),
    onSettled: refresh,
  });

  const moveItem = (list: RubricItem[], sourceId: string, targetId: string, after: boolean) => {
    const ids = list.map((item) => item.id);
    const from = ids.indexOf(sourceId);
    const target = ids.indexOf(targetId);
    if (from < 0 || target < 0 || from === target) return;
    ids.splice(from, 1);
    const insertAt = target + (after ? 1 : 0) - (from < target + (after ? 1 : 0) ? 1 : 0);
    ids.splice(insertAt, 0, sourceId);
    if (ids.every((id, index) => id === list[index].id)) return;
    reorder.mutate(ids);
  };

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorMsg error={q.error} />;
  return (
    <>
      <div className="page-head">
        <h1>Rubric</h1>
        {isAdmin && (
          <div className="row">
            {unlocked ? (
              <>
                <span className="tag warn">Unlocked for editing</span>
                <button type="button" onClick={() => setUnlocked.mutate(false)}>
                  Lock rubric
                </button>
              </>
            ) : (
              <ConfirmButton
                label="Unlock rubric"
                title="Unlock the rubric?"
                body={
                  <p>
                    Once any score exists the rubric is locked. Unlocking lets admins change items even though TAs may already have graded
                    with them. This is logged.
                  </p>
                }
                confirmLabel="Unlock"
                onConfirm={() => setUnlocked.mutateAsync(true)}
              />
            )}
          </div>
        )}
      </div>
      <ErrorMsg error={setUnlocked.error} />
      <ErrorMsg error={reorder.error} />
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
      {SECTIONS.map((s) => {
        const list = items.filter((i) => i.section === s.key);
        return (
          <div className="section" key={s.key}>
            <div className="spread">
              <h2>{s.label}</h2>
              <div className="row">
                <span className="muted">{maxFor(items, s.key)} points</span>
                {isAdmin && (
                  <button type="button" onClick={() => { setEditing(!editing); setAdding(false); }}>
                    {editing ? 'Done editing' : 'Edit rubric'}
                  </button>
                )}
              </div>
            </div>
            {list.length === 0 && !editing ? (
              <Empty>No items yet.</Empty>
            ) : (
              <div className="table-wrap">
                <table className="rubric-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Description / Instructions</th>
                      {editing && <th><span className="sr-only">Actions</span></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((i) =>
                      editing ? (
                        <EditRow
                          key={i.id}
                          item={i}
                          onSaved={refresh}
                          dragging={draggingId === i.id}
                          dropTarget={dropId === i.id}
                          dragEnabled={!reorder.isPending}
                          onMoveBy={(delta) => {
                            const index = list.findIndex((item) => item.id === i.id);
                            const neighbor = list[index + delta];
                            if (neighbor) moveItem(list, i.id, neighbor.id, delta > 0);
                          }}
                          onDragStart={(e) => {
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
                            moveItem(list, draggingId ?? '', i.id, e.clientY > bounds.top + bounds.height / 2);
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
                    {editing && adding && (
                      <AddItem
                        section={s.key}
                        nextSort={(list.at(-1)?.sort ?? 0) + 1}
                        onAdded={() => { setAdding(false); refresh(); }}
                        onCancel={() => setAdding(false)}
                      />
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {editing && !adding && (
              <button type="button" className="rubric-add-row" aria-label="Add rubric row" title="Add row" onClick={() => setAdding(true)}>
                +
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}

function EditRow({ item, onSaved, dragging, dropTarget, dragEnabled, onMoveBy, onDragStart, onDragEnd, onDragOver, onDrop }: {
  item: RubricItem;
  onSaved: () => void;
  dragging: boolean;
  dropTarget: boolean;
  dragEnabled: boolean;
  onMoveBy: (delta: number) => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLTableRowElement>) => void;
  onDrop: (event: DragEvent<HTMLTableRowElement>) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [desc, setDesc] = useState(item.description ?? '');
  const [max, setMax] = useState(String(item.max_points));
  const save = useMutation({
    mutationFn: async () =>
      must(
        await supabase
          .from('rubric_items')
          .update({ title: title.trim(), description: desc.trim() || null, max_points: Number(max) })
          .eq('id', item.id),
      ),
    onSuccess: onSaved,
  });
  const dirty = title !== item.title || desc !== (item.description ?? '') || Number(max) !== Number(item.max_points);
  return (
    <tr className={`${dragging ? 'rubric-dragging' : ''} ${dropTarget ? 'rubric-drop-target' : ''}`} onDragOver={onDragOver} onDrop={onDrop}>
      <td style={{ verticalAlign: 'top', paddingTop: 6 }}>
        <div className="rubric-title-edit">
          <button
            type="button"
            className="rubric-drag-handle"
            draggable={dragEnabled}
            disabled={!dragEnabled}
            aria-label={`Reorder ${item.title}`}
            title="Drag to reorder, or use arrow keys"
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                onMoveBy(e.key === 'ArrowUp' ? -1 : 1);
              }
            }}
          >
            ⋮⋮
          </button>
          <input type="text" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
      </td>
      <td style={{ paddingTop: 6, paddingBottom: 6 }}>
        <textarea
          aria-label="Description / Instructions"
          placeholder="Description / Instructions"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          rows={desc.includes('\n') ? 6 : 2}
          style={{ marginTop: 4, fontSize: '0.85rem' }}
        />
        <Levels item={item} />
        <label className="rubric-max-label">
          Max points{' '}
          <input
            type="number"
            min={0.5}
            step={0.5}
            value={max}
            onChange={(e) => setMax(e.target.value)}
          />
        </label>
        <ErrorMsg error={save.error} />
      </td>
      <td style={{ verticalAlign: 'top', paddingTop: 6, whiteSpace: 'nowrap' }}>
        <button type="button" onClick={() => save.mutate()} disabled={!dirty || !title.trim() || !(Number(max) > 0) || save.isPending}>
          Save
        </button>{' '}
        <ConfirmButton
          label="Delete"
          danger
          title="Delete rubric item?"
          body={
            <p>
              Delete <strong>{item.title}</strong>. Any scores entered for it are deleted too.
            </p>
          }
          confirmLabel="Delete"
          onConfirm={async () => {
            must(await supabase.from('rubric_items').delete().eq('id', item.id));
            onSaved();
          }}
        />
      </td>
    </tr>
  );
}

function AddItem({ section, nextSort, onAdded, onCancel }: { section: RubricItem['section']; nextSort: number; onAdded: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [max, setMax] = useState('');
  const add = useMutation({
    mutationFn: async () =>
      must(await supabase.from('rubric_items').insert({ section, title: title.trim(), description: desc.trim() || null, max_points: Number(max), sort: nextSort })),
    onSuccess: onAdded,
  });
  return (
    <tr>
      <td>
        <input aria-label="New item title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
      </td>
      <td>
        <textarea
          aria-label="New item description / instructions"
          placeholder="Description / Instructions"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          rows={2}
        />
        <label className="rubric-max-label">
          Max points{' '}
          <input type="number" min={0.5} step={0.5} value={max} onChange={(e) => setMax(e.target.value)} />
        </label>
        <ErrorMsg error={add.error} />
      </td>
      <td className="rubric-row-actions">
        <button type="button" onClick={() => add.mutate()} disabled={!title.trim() || !(Number(max) > 0) || add.isPending}>
          Add
        </button>{' '}
        <button type="button" onClick={onCancel} disabled={add.isPending}>Cancel</button>
      </td>
    </tr>
  );
}

/** The scoring levels TAs click on the score sheet (set in supabase/rubric.sql). */
function Levels({ item }: { item: RubricItem }) {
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
