import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSubject } from '../lib/auth';
import { useRubric, useSettings } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { maxFor, sortRubric, type RubricItem } from '../lib/grading';
import { ConfirmButton, Empty, ErrorMsg, Loading } from '../components/ui';

const SECTIONS: { key: RubricItem['section']; label: string }[] = [
  { key: 'written_code', label: 'Written code (group)' },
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
  const items = sortRubric(q.data ?? []);
  const unlocked = settings.data?.rubric_unlocked ?? false;
  const refresh = () => qc.invalidateQueries({ queryKey: ['rubric'] });

  const setUnlocked = useMutation({
    mutationFn: async (v: boolean) => must(await supabase.from('settings').update({ rubric_unlocked: v }).eq('id', true)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });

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
              <span className="muted">{maxFor(items, s.key)} points</span>
            </div>
            {list.length === 0 ? (
              <Empty>No items yet.</Empty>
            ) : (
              <div className="table-wrap">
                <table className="rubric-table">
                  <thead>
                    <tr>
                      <th style={{ width: '3rem' }}>Order</th>
                      <th>Item</th>
                      <th className="num">Max points</th>
                      {isAdmin && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((i) =>
                      isAdmin ? (
                        <EditRow key={i.id} item={i} onSaved={refresh} />
                      ) : (
                        <tr key={i.id}>
                          <td>{i.sort}</td>
                          <td>
                            <strong>{i.title}</strong>
                            {i.description && <div className="muted rubric-desc">{i.description}</div>}
                            <Levels item={i} />
                          </td>
                          <td className="num">{i.max_points}</td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {isAdmin && <AddItem section={s.key} nextSort={(list.at(-1)?.sort ?? 0) + 1} onSaved={refresh} />}
          </div>
        );
      })}
    </>
  );
}

function EditRow({ item, onSaved }: { item: RubricItem; onSaved: () => void }) {
  const [title, setTitle] = useState(item.title);
  const [desc, setDesc] = useState(item.description ?? '');
  const [max, setMax] = useState(String(item.max_points));
  const [sort, setSort] = useState(String(item.sort));
  const save = useMutation({
    mutationFn: async () =>
      must(
        await supabase
          .from('rubric_items')
          .update({ title: title.trim(), description: desc.trim() || null, max_points: Number(max), sort: Number(sort) })
          .eq('id', item.id),
      ),
    onSuccess: onSaved,
  });
  const dirty =
    title !== item.title || desc !== (item.description ?? '') || Number(max) !== Number(item.max_points) || Number(sort) !== item.sort;
  return (
    <tr>
      <td style={{ verticalAlign: 'top', paddingTop: 6 }}>
        <input type="number" aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value)} style={{ width: '3.5rem' }} />
      </td>
      <td style={{ paddingTop: 6, paddingBottom: 6 }}>
        <input type="text" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea
          aria-label="Description"
          placeholder="Description"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          rows={desc.includes('\n') ? 6 : 2}
          style={{ marginTop: 4, fontSize: '0.85rem' }}
        />
        <Levels item={item} />
        <ErrorMsg error={save.error} />
      </td>
      <td className="num" style={{ verticalAlign: 'top', paddingTop: 6 }}>
        <input
          type="number"
          aria-label="Max points"
          min={0.5}
          step={0.5}
          value={max}
          onChange={(e) => setMax(e.target.value)}
          style={{ width: '5rem', textAlign: 'right' }}
        />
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

function AddItem({ section, nextSort, onSaved }: { section: RubricItem['section']; nextSort: number; onSaved: () => void }) {
  const [title, setTitle] = useState('');
  const [max, setMax] = useState('');
  const add = useMutation({
    mutationFn: async () =>
      must(await supabase.from('rubric_items').insert({ section, title: title.trim(), max_points: Number(max), sort: nextSort })),
    onSuccess: () => {
      setTitle('');
      setMax('');
      onSaved();
    },
  });
  return (
    <form
      className="row"
      style={{ marginTop: '0.75rem', alignItems: 'flex-end' }}
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <div style={{ flex: 1, minWidth: 200 }}>
        <label htmlFor={`add-${section}`}>New item</label>
        <input id={`add-${section}`} type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div>
        <label htmlFor={`addmax-${section}`}>Max points</label>
        <input
          id={`addmax-${section}`}
          type="number"
          min={0.5}
          step={0.5}
          value={max}
          onChange={(e) => setMax(e.target.value)}
          style={{ width: '6rem' }}
        />
      </div>
      <button type="submit" disabled={!title.trim() || !(Number(max) > 0) || add.isPending}>
        Add item
      </button>
      <div style={{ flexBasis: '100%' }}>
        <ErrorMsg error={add.error} />
      </div>
    </form>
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
