import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { StatusTag } from './ui';
import { fmtRange } from '../lib/time';
import type { OverviewRow } from '../lib/types';
import { groupLabel } from '../lib/groups';

/** What the TA should do next for a group, and a sort rank (lower = sooner). */
export function nextAction(g: OverviewRow, now = new Date()): { rank: number; label: string } {
  const closed = g.window_closes_at ? new Date(g.window_closes_at) <= now && !g.window_reopened : false;
  const allFilled = g.member_count > 0 && g.filled_count >= g.member_count;
  if (!g.meeting_starts) {
    if (!g.window_closes_at) return { rank: 6, label: 'Set review dates' };
    if (closed || allFilled) return { rank: 0, label: 'Schedule meeting' };
    return { rank: 3, label: 'Waiting for students' };
  }
  if (g.sheet_status === 'submitted') return { rank: 7, label: 'Done' };
  if (new Date(g.meeting_starts) <= now) return { rank: 1, label: g.sheet_status === 'draft' ? 'Finish grading' : 'Grade' };
  if (g.sheet_status === 'draft') return { rank: 2, label: 'Grading in progress' };
  return { rank: 4, label: 'Meeting scheduled' };
}

type SortKey = 'group' | 'ta' | 'meeting' | 'scores' | 'written' | 'review' | 'next';
const SHEET_ORDER = { not_started: 0, draft: 1, submitted: 2 } as const;
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Compare two rows on one column, ascending. Empty values (no TA, no meeting, no score) are handled by the caller. */
function value(g: OverviewRow, key: SortKey): string | number | null {
  switch (key) {
    case 'group':
      return groupLabel(g.name);
    case 'ta':
      return g.tas.map((t) => t.name).join(', ') || null;
    case 'meeting':
      return g.meeting_starts ? new Date(g.meeting_starts).getTime() : null;
    case 'scores':
      return SHEET_ORDER[g.sheet_status];
    case 'written':
      return g.written_total;
    case 'review':
      return g.review_total;
    case 'next':
      return nextAction(g).rank;
  }
}

export function sortGroups(rows: OverviewRow[], key: SortKey, dir: 'asc' | 'desc'): OverviewRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a, key);
    const y = value(b, key);
    // Blanks always go last, whichever direction.
    if (x == null || y == null) return x == null && y == null ? byName(a.name, b.name) : x == null ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : byName(String(x), String(y));
    return c * sign || byName(a.name, b.name);
  });
}

function SortTh({
  k,
  label,
  num,
  sort,
  onSort,
}: {
  k: SortKey;
  label: string;
  num?: boolean;
  sort: Sort | null;
  onSort: (k: SortKey) => void;
}) {
  const active = sort?.key === k;
  return (
    <th className={num ? 'num' : undefined} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={`sort-btn${active ? ' active' : ''}`} onClick={() => onSort(k)}>
        {label}
        <svg className="sort-icon" width="8" height="12" viewBox="0 0 8 12" aria-hidden="true">
          <path d="M4 0.5 7.5 5h-7z" className={active && sort.dir === 'asc' ? 'on' : undefined} />
          <path d="M4 11.5 0.5 7h7z" className={active && sort.dir === 'desc' ? 'on' : undefined} />
        </svg>
      </button>
    </th>
  );
}

type Sort = { key: SortKey; dir: 'asc' | 'desc' };

export function GroupTable({
  rows,
  showTa,
  showTotals,
  defaultSort,
}: {
  rows: OverviewRow[];
  showTa?: boolean;
  showTotals?: boolean;
  /** Starting sort. Without it the table keeps the order the page passed in (most urgent first). */
  defaultSort?: Sort;
}) {
  const navigate = useNavigate();
  const [chosen, setChosen] = useState<Sort | null>(null);
  const sort = chosen ?? defaultSort ?? null;
  const sorted = useMemo(() => (sort ? sortGroups(rows, sort.key, sort.dir) : rows), [rows, sort]);
  // Click: ascending, then descending, then back to the default order.
  const cycle = (key: SortKey) =>
    setChosen(sort?.key !== key ? { key, dir: 'asc' } : sort.dir === 'asc' ? { key, dir: 'desc' } : null);
  const th = (k: SortKey, label: string, num?: boolean) => <SortTh k={k} label={label} num={num} sort={sort} onSort={cycle} />;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {th('group', 'Group')}
            <th>Members</th>
            {showTa && th('ta', 'TA')}
            <th className="num">Availability</th>
            {th('meeting', 'Meeting')}
            <th className="num">Files</th>
            {th('scores', 'Scores')}
            {showTotals && th('written', 'Written', true)}
            {showTotals && th('review', 'Review (sum)', true)}
            {th('next', 'Next')}
          </tr>
        </thead>
        <tbody>
          {sorted.map((g) => {
            const na = nextAction(g);
            return (
              <tr key={g.group_id} className="clickable" onClick={() => navigate(`/groups/${g.group_id}`)}>
                <td>
                  <a
                    href={`/groups/${g.group_id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(`/groups/${g.group_id}`);
                    }}
                  >
                    {groupLabel(g.name)}
                  </a>
                </td>
                <td style={{ fontSize: '0.85rem' }}>{g.members.map((m) => m.name).join(', ')}</td>
                {showTa && (
                  <td style={{ fontSize: '0.85rem' }}>{g.tas.map((t) => t.name).join(', ') || <span className="tag error">None</span>}</td>
                )}
                <td className="num">
                  {g.filled_count}/{g.member_count}
                </td>
                <td style={{ whiteSpace: 'nowrap', fontSize: '0.85rem' }}>
                  {g.meeting_starts ? (
                    <>
                      {fmtRange(g.meeting_starts, g.meeting_ends!)}
                      {g.meeting_locked === false && (
                        <span className="tag warn" style={{ marginLeft: 4 }}>
                          Tentative
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="muted">Not set</span>
                  )}
                </td>
                <td className="num">{g.submission_count}</td>
                <td>
                  <StatusTag status={g.sheet_status} />
                </td>
                {showTotals && <td className="num">{g.written_total ?? ''}</td>}
                {showTotals && <td className="num">{g.review_total ?? ''}</td>}
                <td style={{ fontSize: '0.85rem' }}>{na.label}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
