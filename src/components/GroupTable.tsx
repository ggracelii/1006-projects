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

export function GroupTable({ rows, showTa, showTotals }: { rows: OverviewRow[]; showTa?: boolean; showTotals?: boolean }) {
  const navigate = useNavigate();
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Group</th>
            <th>Members</th>
            {showTa && <th>TA</th>}
            <th className="num">Availability</th>
            <th>Meeting</th>
            <th className="num">Files</th>
            <th>Scores</th>
            {showTotals && <th className="num">Written</th>}
            {showTotals && <th className="num">Review (sum)</th>}
            <th>Next</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => {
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
