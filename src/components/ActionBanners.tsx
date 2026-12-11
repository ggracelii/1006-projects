import { Link } from 'react-router-dom';
import { useMeetingStatus } from '../lib/queries';
import { isTestGroup } from '../lib/groups';
import { fmtDateTime } from '../lib/time';
import { emailDue, useNow } from './GroupSchedule';
import { ErrorMsg } from './ui';

type Row = { group_id: string; name: string };

/** One bullet per group: its name linking to the Schedule tab, and the meeting time. */
function GroupList({ items }: { items: { row: Row; when: string }[] }) {
  return (
    <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.25rem', columns: '16rem', columnGap: '2rem' }}>
      {items.map(({ row, when }) => (
        <li key={row.group_id} style={{ breakInside: 'avoid' }}>
          <Link to={`/groups/${row.group_id}/schedule`}>{row.name}</Link>
          <span style={{ opacity: 0.8 }}> · {when}</span>
        </li>
      ))}
    </ul>
  );
}

/** Group names as links to each group's Schedule tab, with an optional note (e.g. the meeting time). */
function GroupLinks({ items }: { items: { row: Row; note?: string }[] }) {
  return (
    <>
      {items.map(({ row, note }, i) => (
        <span key={row.group_id}>
          {i > 0 && ', '}
          <Link to={`/groups/${row.group_id}/schedule`}>{row.name}</Link>
          {note && <span style={{ opacity: 0.8 }}> ({note})</span>}
        </span>
      ))}
    </>
  );
}

/**
 * To-do banners for a list of groups (My groups, Dashboard): groups with no meeting yet, then emails still to
 * send: the reminder for reviews in the next 24 hours, otherwise the confirmation. Test groups are left out.
 */
export function ActionBanners({ rows }: { rows: Row[] }) {
  const q = useMeetingStatus();
  const now = useNow();
  if (!q.data) return <ErrorMsg error={q.error} />;
  const byGroup = new Map(q.data.map((m) => [m.group_id, m]));
  const real = rows.filter((r) => !isTestGroup(r.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const unscheduled = real.filter((r) => !byGroup.has(r.group_id));
  const due = real
    .flatMap((row) => {
      const m = byGroup.get(row.group_id);
      const kind = m ? emailDue(m, now) : null;
      return m && kind ? [{ row, kind, m }] : [];
    })
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at));
  const reminders = due.filter((d) => d.kind === 'reminder');
  const confirmations = due.filter((d) => d.kind === 'confirmation');
  const s = (n: number) => (n === 1 ? '' : 's');
  return (
    <>
      {unscheduled.length > 0 && (
        <div className="banner amber" role="status" style={{ display: 'block' }}>
          <strong>
            Schedule meetings: {unscheduled.length} group{s(unscheduled.length)} {unscheduled.length === 1 ? 'has' : 'have'} no meeting yet.
          </strong>{' '}
          <GroupLinks items={unscheduled.map((row) => ({ row }))} />
        </div>
      )}
      {(reminders.length > 0 || confirmations.length > 0) && (
        <div className="banner error" role="alert" style={{ display: 'block' }}>
          {reminders.length > 0 && (
            <div>
              <strong>
                Send reminder emails: {reminders.length} group{s(reminders.length)} with a review in the next 24 hours.
              </strong>{' '}
              <GroupList items={reminders.map((d) => ({ row: d.row, when: fmtDateTime(d.m.starts_at) }))} />
            </div>
          )}
          {confirmations.length > 0 && (
            <div style={reminders.length > 0 ? { marginTop: '0.75rem' } : undefined}>
              <strong>
                Send confirmation emails: {confirmations.length} group{s(confirmations.length)} not confirmed yet.
              </strong>{' '}
              <GroupList items={confirmations.map((d) => ({ row: d.row, when: fmtDateTime(d.m.starts_at) }))} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
