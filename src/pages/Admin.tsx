import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth, useSubject } from '../lib/auth';
import { useOverview } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { scoreSheetRows, type RubricItem, type ScoreRow } from '../lib/grading';
import { downloadXlsx } from '../lib/xlsx';
import { previewImport, type ImportPreview, type Role } from '../lib/importRoster';
import { fmtDateTime, fromNyInput, toNyInput } from '../lib/time';
import { GroupTable, nextAction } from '../components/GroupTable';
import { ConfirmButton, Empty, ErrorMsg, Loading } from '../components/ui';
import { groupLabel, isTestGroup, testGroupNote } from '../lib/groups';
import { nudgeEmail } from '../lib/email';
import { EmailButton } from '../components/EmailButton';
import type { OverviewRow } from '../lib/types';

/** Page through a table past PostgREST's default 1000-row cap. */
async function fetchAll<T>(table: string, select = '*'): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = must(
      await supabase
        .from(table)
        .select(select)
        .range(from, from + 999),
    ) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

const today = () => new Date().toISOString().slice(0, 10);

// ───────────────────────── Dashboard ─────────────────────────

export function Dashboard() {
  const q = useOverview();
  const [ta, setTa] = useState('');
  const [status, setStatus] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportErr, setExportErr] = useState<unknown>(null);
  const rows = useMemo(() => q.data ?? [], [q.data]);
  const tas = useMemo(
    () => [...new Map(rows.flatMap((r) => r.tas).map((t) => [t.email, t.name])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [rows],
  );
  const filtered = rows
    .filter((r) => !ta || r.tas.some((t) => t.email === ta))
    .filter((r) => !status || r.sheet_status === status)
    .sort((a, b) => nextAction(a).rank - nextAction(b).rank || a.name.localeCompare(b.name));
  // Totals leave out test groups (Group 999).
  const real = rows.filter((r) => !isTestGroup(r.name));
  const testCount = rows.length - real.length;
  const scheduled = real.filter((r) => r.meeting_starts).length;
  const submitted = real.filter((r) => r.sheet_status === 'submitted').length;

  const exportScores = async () => {
    setExporting(true);
    setExportErr(null);
    try {
      const [roster, members, sheets, scores, rubric, profiles, meetings] = await Promise.all([
        fetchAll<{ email: string; uni: string; legal_name: string; role: Role }>('roster'),
        fetchAll<{ group_id: string; email: string }>('group_members'),
        fetchAll<{ id: string; group_id: string; status: string }>('score_sheets'),
        fetchAll<ScoreRow>('scores'),
        fetchAll<RubricItem>('rubric_items'),
        fetchAll<{ email: string; preferred_name: string | null }>('profiles', 'email,preferred_name'),
        fetchAll<{ group_id: string; starts_at: string }>('meetings', 'group_id,starts_at'),
      ]);
      const meetingOf = new Map(meetings.map((m) => [m.group_id, m.starts_at]));
      const groupOf = new Map(members.map((m) => [m.email, m.group_id]));
      const ov = new Map(rows.map((r) => [r.group_id, r]));
      const sheetOf = new Map(sheets.map((s) => [s.group_id, s]));
      const pref = new Map(profiles.map((p) => [p.email, p.preferred_name]));
      const students = roster
        .filter((r) => r.role === 'student')
        .map((r) => {
          const gid = groupOf.get(r.email);
          const g = gid ? ov.get(gid) : undefined;
          const sh = gid ? sheetOf.get(gid) : undefined;
          return {
            uni: r.uni,
            name: pref.get(r.email) || r.legal_name,
            email: r.email,
            group: g?.name ?? '',
            ta: g?.tas.map((t) => t.name).join('; ') ?? '',
            sheetId: sh?.id ?? null,
            sheetStatus: sh?.status ?? 'not_started',
            review: gid && meetingOf.get(gid) ? fmtDateTime(meetingOf.get(gid)!) : '',
          };
        })
        .filter((s) => !isTestGroup(s.group))
        .sort((a, b) => a.group.localeCompare(b.group) || a.uni.localeCompare(b.uni));
      downloadXlsx(`engi1006-scores-${today()}.xlsx`, scoreSheetRows(students, rubric, scores), 'Scores');
    } catch (e) {
      setExportErr(e);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <h1>Dashboard</h1>
        <button type="button" onClick={exportScores} disabled={exporting}>
          {exporting ? 'Exporting…' : 'Export scores (.xlsx)'}
        </button>
      </div>
      <ErrorMsg error={exportErr} />
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorMsg error={q.error} />
      ) : (
        <>
          <div style={{ marginBottom: '1.5rem' }}>
            <div className="stat">
              <b>{real.length}</b>
              <span>groups</span>
              {testCount > 0 && (
                <span className="faint" style={{ display: 'block', fontSize: '0.75rem' }}>
                  + {testGroupNote(testCount)}
                </span>
              )}
            </div>
            <div className="stat">
              <b>{scheduled}</b>
              <span>scheduled</span>
            </div>
            <div className="stat">
              <b>{submitted}</b>
              <span>sheets submitted</span>
            </div>
            <div className="stat">
              <b>{real.filter((r) => r.tas.length === 0).length}</b>
              <span>without a TA</span>
            </div>
          </div>
          <div className="row" style={{ marginBottom: '0.75rem' }}>
            <div>
              <label htmlFor="f-ta">TA</label>
              <select id="f-ta" value={ta} onChange={(e) => setTa(e.target.value)}>
                <option value="">All TAs</option>
                {tas.map(([email, name]) => (
                  <option key={email} value={email}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="f-st">Scores</label>
              <select id="f-st" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Any status</option>
                <option value="not_started">Not started</option>
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
              </select>
            </div>
            <span className="muted" style={{ alignSelf: 'flex-end' }}>
              {filtered.length} shown
            </span>
          </div>
          {filtered.length === 0 ? <Empty>No groups match these filters.</Empty> : <GroupTable rows={filtered} showTa showTotals />}
        </>
      )}
    </>
  );
}

// ───────────────────────── Groups ─────────────────────────

/** Emails of students who have entered any availability (read-only; one row each). */
function useFilledEmails() {
  return useQuery({
    queryKey: ['filledEmails'],
    queryFn: async () => {
      const out = new Set<string>();
      for (let from = 0; ; from += 1000) {
        const rows = must(
          await supabase
            .from('profiles')
            .select('email, availability!inner(user_id)')
            .eq('role', 'student')
            .limit(1, { referencedTable: 'availability' })
            .order('email')
            .range(from, from + 999),
        ) as { email: string }[];
        for (const r of rows) out.add(r.email);
        if (rows.length < 1000) return out;
      }
    },
  });
}

/** Head-TA nudge to every student, in every real group without a meeting yet, who hasn't entered availability. */
function NudgeAll({ rows }: { rows: OverviewRow[] }) {
  const filledQ = useFilledEmails();
  const targets = rows.filter((r) => !isTestGroup(r.name) && !r.meeting_starts && r.filled_count < r.member_count);
  const recipients = filledQ.data
    ? targets.flatMap((r) => r.members.filter((m) => !filledQ.data.has(m.email)).map((m) => ({ name: m.name, email: m.email })))
    : [];
  // Deadline in the email: the one most groups have (they can differ after a reopen).
  const counts = new Map<string, number>();
  for (const r of targets) if (r.window_closes_at) counts.set(r.window_closes_at, (counts.get(r.window_closes_at) ?? 0) + 1);
  const closesAt = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (filledQ.error) return <ErrorMsg error={filledQ.error} />;
  if (!filledQ.data || !closesAt) return null;
  const groups = new Set(targets.filter((r) => r.members.some((m) => !filledQ.data.has(m.email))).map((r) => r.group_id)).size;
  return (
    <div className="row" style={{ marginBottom: '0.75rem', alignItems: 'center' }}>
      <EmailButton
        label={`Nudge all students (${recipients.length})`}
        email={nudgeEmail(closesAt, { fromTa: false })}
        recipients={recipients}
      />
      <span className="muted" style={{ fontSize: '0.85rem' }}>
        {recipients.length
          ? `${recipients.length} student${recipients.length === 1 ? '' : 's'} in ${groups} group${groups === 1 ? '' : 's'} haven't entered availability (groups with a meeting already set, and the test group, are left out).`
          : 'Every student in a group without a meeting has entered availability.'}
      </span>
    </div>
  );
}

export function AdminGroups() {
  const q = useOverview();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: async () => must(await supabase.from('groups').insert({ name: name.trim() })),
    onSuccess: () => {
      setName('');
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
  const s = search.trim().toLowerCase();
  const rows = (q.data ?? []).filter(
    (r) =>
      !s ||
      r.name.toLowerCase().includes(s) ||
      (r.project_title ?? '').toLowerCase().includes(s) ||
      r.members.some((m) => m.name.toLowerCase().includes(s) || m.email.includes(s) || m.uni.includes(s)) ||
      r.tas.some((t) => t.name.toLowerCase().includes(s)),
  );
  return (
    <>
      <div className="page-head">
        <h1>Groups</h1>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <input
            type="text"
            aria-label="New group name"
            placeholder="New group name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            style={{ width: 200 }}
          />
          <button type="submit" disabled={!name.trim() || create.isPending}>
            Create group
          </button>
        </form>
      </div>
      <ErrorMsg error={create.error} />
      {q.data && <NudgeAll rows={q.data} />}
      <div className="field" style={{ maxWidth: 360 }}>
        <label htmlFor="g-search">Search groups, members, UNIs, TAs</label>
        <input id="g-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorMsg error={q.error} />
      ) : rows.length === 0 ? (
        <Empty>No groups match.</Empty>
      ) : (
        <GroupTable rows={rows} showTa />
      )}
    </>
  );
}

// ───────────────────────── People ─────────────────────────

interface PersonRow {
  email: string;
  uni: string;
  legal_name: string;
  role: Role;
  preferred_name: string | null;
  profile_id: string | null;
  group: string;
}

export function AdminPeople() {
  const { viewAs, realProfile: profile } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const q = useQuery({
    queryKey: ['people'],
    queryFn: async () => {
      const [roster, profiles, members, groups, tas] = await Promise.all([
        fetchAll<{ email: string; uni: string; legal_name: string; role: Role }>('roster'),
        fetchAll<{ id: string; email: string; preferred_name: string | null }>('profiles', 'id,email,preferred_name'),
        fetchAll<{ group_id: string; email: string }>('group_members'),
        fetchAll<{ id: string; name: string }>('groups', 'id,name'),
        fetchAll<{ group_id: string; ta_email: string }>('ta_assignments'),
      ]);
      const gname = new Map(groups.map((g) => [g.id, g.name]));
      const prof = new Map(profiles.map((p) => [p.email, p]));
      const grp = new Map(members.map((m) => [m.email, gname.get(m.group_id) ?? '']));
      const taCount = new Map<string, number>();
      for (const t of tas) taCount.set(t.ta_email, (taCount.get(t.ta_email) ?? 0) + 1);
      return roster
        .map((r): PersonRow => ({
          ...r,
          preferred_name: prof.get(r.email)?.preferred_name ?? null,
          profile_id: prof.get(r.email)?.id ?? null,
          group: r.role === 'student' ? (grp.get(r.email) ?? '') : taCount.get(r.email) ? `${taCount.get(r.email)} groups` : '',
        }))
        .sort((a, b) => a.role.localeCompare(b.role) || a.legal_name.localeCompare(b.legal_name));
    },
  });
  const changeRole = useMutation({
    mutationFn: async ({ email, role }: { email: string; role: Role }) =>
      must(await supabase.from('roster').update({ role }).eq('email', email)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['people'] }),
  });
  const s = search.trim().toLowerCase();
  const rows = (q.data ?? [])
    .filter((p) => !role || p.role === role)
    .filter(
      (p) =>
        !s ||
        p.email.includes(s) ||
        p.uni.includes(s) ||
        p.legal_name.toLowerCase().includes(s) ||
        (p.preferred_name ?? '').toLowerCase().includes(s) ||
        p.group.toLowerCase().includes(s),
    );

  const startViewAs = async (p: PersonRow) => {
    await viewAs({ email: p.email, profileId: p.profile_id, role: p.role, name: p.preferred_name || p.legal_name });
    navigate('/');
  };

  return (
    <>
      <div className="page-head">
        <h1>People</h1>
        {q.data && (
          <span className="muted">
            {rows.length} of {q.data.length}
          </span>
        )}
      </div>
      <div className="row" style={{ marginBottom: '0.75rem', alignItems: 'flex-end' }}>
        <div style={{ minWidth: 280 }}>
          <label htmlFor="p-search">Search name, email, UNI, group</label>
          <input id="p-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div>
          <label htmlFor="p-role">Role</label>
          <select id="p-role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">All</option>
            <option value="student">Students</option>
            <option value="ta">TAs</option>
            <option value="admin">Admins</option>
          </select>
        </div>
      </div>
      <ErrorMsg error={changeRole.error} />
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorMsg error={q.error} />
      ) : rows.length === 0 ? (
        <Empty>Nobody matches.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>UNI</th>
                <th>Email</th>
                <th>Role</th>
                <th>Group</th>
                <th>Signed in</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 400).map((p) => (
                <tr key={p.email}>
                  <td>
                    {p.preferred_name || p.legal_name}
                    {p.preferred_name && p.preferred_name !== p.legal_name && (
                      <div className="faint" style={{ fontSize: '0.8rem' }}>
                        {p.legal_name}
                      </div>
                    )}
                  </td>
                  <td className="mono">{p.uni}</td>
                  <td style={{ fontSize: '0.85rem' }}>{p.email}</td>
                  <td>
                    <select
                      aria-label={`Role for ${p.email}`}
                      value={p.role}
                      disabled={p.email === profile?.email}
                      onChange={(e) => {
                        const next = e.target.value as Role;
                        if (window.confirm(`Change ${p.email} from ${p.role} to ${next}? This changes what they can see.`))
                          changeRole.mutate({ email: p.email, role: next });
                      }}
                      style={{ width: 'auto', padding: '0.2rem 0.4rem' }}
                    >
                      <option value="student">student</option>
                      <option value="ta">ta</option>
                      <option value="admin">admin</option>
                    </select>
                  </td>
                  <td style={{ fontSize: '0.85rem' }}>{p.group ? groupLabel(p.group) : <span className="faint">—</span>}</td>
                  <td>{p.profile_id ? 'Yes' : <span className="muted">No</span>}</td>
                  <td style={{ textAlign: 'right' }}>
                    {p.role !== 'admin' && (
                      <button type="button" onClick={() => startViewAs(p)}>
                        View as
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 400 && (
            <p className="muted" style={{ padding: '0.5rem 0.75rem' }}>
              Showing the first 400. Search to narrow it down.
            </p>
          )}
        </div>
      )}
    </>
  );
}

// ───────────────────────── Windows ─────────────────────────

/** Admins: every group. TAs: only the groups they TA (RLS and upsert_windows enforce this). */
export function AdminWindows() {
  const qc = useQueryClient();
  const subject = useSubject();
  const isAdmin = subject.role === 'admin';
  const canEdit = !subject.readOnly;
  // Admin viewing as a TA: RLS would return every group, so narrow to that TA's groups.
  const narrowTo = isAdmin ? null : subject.email;
  const groupsQ = useQuery({
    queryKey: ['windowGroups', narrowTo],
    queryFn: async () => {
      if (!narrowTo) return must(await supabase.from('groups').select('id,name').order('name')) as { id: string; name: string }[];
      const rows = must(await supabase.from('ta_assignments').select('groups(id,name)').eq('ta_email', narrowTo)) as unknown as {
        groups: { id: string; name: string } | null;
      }[];
      return rows.flatMap((r) => (r.groups ? [r.groups] : [])).sort((a, b) => a.name.localeCompare(b.name));
    },
  });
  const windowsQ = useQuery({
    queryKey: ['allWindows'],
    queryFn: async () =>
      fetchAll<{
        group_id: string;
        start_date: string;
        end_date: string;
        day_start: string;
        day_end: string;
        slot_minutes: number;
        meeting_minutes: number;
        default_location: string;
        closes_at: string;
        reopened: boolean;
      }>('availability_windows'),
  });
  const byGroup = new Map((windowsQ.data ?? []).map((w) => [w.group_id, w]));
  const [form, setForm] = useState({
    start_date: '2026-12-12',
    end_date: '2026-12-23',
    day_start: '09:00',
    day_end: '21:00',
    slot_minutes: 20,
    meeting_minutes: 20,
    location: 'CS@CU SLC in Schermerhorn',
    closes_at: '2026-12-10T23:59',
  });
  const [scope, setScope] = useState<'all' | 'some'>('all');
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  const save = useMutation({
    mutationFn: async () =>
      must(
        await supabase.rpc('upsert_windows', {
          group_ids: scope === 'all' ? null : [...chosen],
          p_start_date: form.start_date,
          p_end_date: form.end_date,
          p_day_start: form.day_start,
          p_day_end: form.day_end,
          p_slot_minutes: form.slot_minutes,
          p_meeting_minutes: form.meeting_minutes,
          p_default_location: form.location,
          p_closes_at: fromNyInput(form.closes_at).toISOString(),
        }),
      ) as number,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['allWindows'] });
      qc.invalidateQueries({ queryKey: ['window'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value }));
  const count = scope === 'all' ? (groupsQ.data?.length ?? 0) : chosen.size;
  const valid =
    form.start_date &&
    form.end_date >= form.start_date &&
    form.day_end > form.day_start &&
    form.closes_at &&
    form.meeting_minutes % form.slot_minutes === 0;
  // Nothing to save when every chosen group already has exactly these settings.
  const targetIds = scope === 'all' ? (groupsQ.data ?? []).map((g) => g.id) : [...chosen];
  const unchanged =
    !!windowsQ.data &&
    targetIds.length > 0 &&
    targetIds.every((id) => {
      const w = byGroup.get(id);
      return (
        !!w &&
        w.start_date === form.start_date &&
        w.end_date === form.end_date &&
        w.day_start.slice(0, 5) === form.day_start &&
        w.day_end.slice(0, 5) === form.day_end &&
        w.slot_minutes === form.slot_minutes &&
        w.meeting_minutes === form.meeting_minutes &&
        w.default_location === form.location.trim() &&
        toNyInput(w.closes_at) === form.closes_at
      );
    });

  return (
    <>
      <div className="page-head">
        <h1>Windows</h1>
        <span className="muted">
          {windowsQ.data?.length ?? 0} of {groupsQ.data?.length ?? 0} groups have a window
        </span>
      </div>
      {groupsQ.data && groupsQ.data.length === 0 && <Empty>You aren't the TA for any groups yet.</Empty>}
      {groupsQ.data && groupsQ.data.length > 0 && (
        <details className="card" open={!isAdmin}>
          <summary>
            <strong>Current windows</strong>
          </summary>
          <div className="table-wrap" style={{ marginTop: '0.5rem' }}>
            <table>
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Days</th>
                  <th>Hours</th>
                  <th className="num">Meeting</th>
                  <th>Fill by</th>
                </tr>
              </thead>
              <tbody>
                {groupsQ.data.map((g) => {
                  const w = byGroup.get(g.id);
                  return (
                    <tr key={g.id}>
                      <td>{groupLabel(g.name)}</td>
                      {w ? (
                        <>
                          <td>
                            {w.start_date} to {w.end_date}
                          </td>
                          <td>
                            {w.day_start.slice(0, 5)}–{w.day_end.slice(0, 5)}
                          </td>
                          <td className="num">{w.meeting_minutes} min</td>
                          <td>
                            {fmtDateTime(w.closes_at)}
                            {w.reopened && <span className="faint"> (reopened)</span>}
                          </td>
                        </>
                      ) : (
                        <td colSpan={4} className="muted">
                          Not set
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {canEdit && (groupsQ.data?.length ?? 0) > 0 && (
        <div className="card">
          <h2>Availability window</h2>
          <p className="muted">
            Times are Eastern. Saving updates the selected groups' review dates and deadline. Existing availability stays in place.
          </p>
          <div className="inline-fields">
            <div className="field">
              <label htmlFor="w-sd">First day</label>
              <input id="w-sd" type="date" value={form.start_date} onChange={set('start_date')} />
            </div>
            <div className="field">
              <label htmlFor="w-ed">Last day</label>
              <input id="w-ed" type="date" value={form.end_date} onChange={set('end_date')} />
            </div>
            <div className="field">
              <label htmlFor="w-ds">Daily start</label>
              <input id="w-ds" type="time" step={900} value={form.day_start} onChange={set('day_start')} />
            </div>
            <div className="field">
              <label htmlFor="w-de">Daily end</label>
              <input id="w-de" type="time" step={900} value={form.day_end} onChange={set('day_end')} />
            </div>
            <div className="field">
              <label htmlFor="w-mm">Meeting length (min)</label>
              <input id="w-mm" type="number" min={form.slot_minutes} step={form.slot_minutes} value={form.meeting_minutes} onChange={set('meeting_minutes')} />
            </div>
            <div className="field">
              <label htmlFor="w-ca">Fill-by deadline</label>
              <input id="w-ca" type="datetime-local" value={form.closes_at} onChange={set('closes_at')} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="w-loc">Default location</label>
            <input id="w-loc" type="text" value={form.location} onChange={set('location')} />
          </div>
          <fieldset style={{ border: 'none', padding: 0, margin: '0 0 1rem' }}>
            <legend style={{ fontSize: '0.875rem', fontWeight: 500, marginBottom: '0.25rem' }}>Apply to</legend>
            <label style={{ fontWeight: 400 }}>
              <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> {isAdmin ? 'All groups' : 'All my groups'}
            </label>
            <label style={{ fontWeight: 400 }}>
              <input type="radio" checked={scope === 'some'} onChange={() => setScope('some')} />{' '}
              Selected groups
            </label>
            {scope === 'some' && (
              <div
                style={{
                  maxHeight: 200,
                  overflowY: 'auto',
                  border: '1px solid var(--border)',
                  borderRadius: 5,
                  padding: '0.5rem',
                  marginTop: '0.5rem',
                  columns: '160px',
                }}
              >
                {groupsQ.data?.map((g) => (
                  <label key={g.id} style={{ fontWeight: 400 }}>
                    <input
                      type="checkbox"
                      checked={chosen.has(g.id)}
                      onChange={(e) =>
                        setChosen((prev) => {
                          const n = new Set(prev);
                          if (e.target.checked) n.add(g.id);
                          else n.delete(g.id);
                          return n;
                        })
                      }
                    />{' '}
                    {g.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          {!valid && <p className="error-text">Check the dates and hours. Meeting length must be a multiple of {form.slot_minutes} minutes.</p>}
          {valid && unchanged && count > 0 && <p className="muted">These groups already have these settings.</p>}
          <ConfirmButton
            label="Save windows"
            className="primary"
            title="Save availability windows?"
            body={
              <p>
                Sets {form.start_date} to {form.end_date}, {form.day_start}–{form.day_end}, {form.meeting_minutes}-minute meetings, fill by{' '}
                {form.closes_at.replace('T', ' ')} for <strong>{count} groups</strong>.
              </p>
            }
            confirmLabel={`Save for ${count} groups`}
            disabled={!valid || count === 0 || unchanged}
            onConfirm={() => save.mutateAsync()}
          />
          {save.isSuccess && (
            <span className="ok-text" style={{ marginLeft: 8 }}>
              Saved for {save.data} groups.
            </span>
          )}
          <ErrorMsg error={save.error} />
        </div>
      )}

    </>
  );
}

// ───────────────────────── Import ─────────────────────────

export function AdminImport() {
  const qc = useQueryClient();
  const [peopleCsv, setPeopleCsv] = useState('');
  const [groupsCsv, setGroupsCsv] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const run = useMutation({
    mutationFn: async () =>
      must(await supabase.rpc('import_roster', { people: preview!.people, groups: preview!.groups })) as { people: number; groups: number },
    onSuccess: () => {
      qc.invalidateQueries();
    },
  });
  const readFile = (setter: (s: string) => void) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setter(await f.text());
    setPreview(null);
  };
  const doPreview = async () => {
    const existing = await fetchAll<{ email: string; uni: string; role: Role }>('roster', 'email,uni,role');
    setPreview(previewImport(peopleCsv, groupsCsv, existing));
    run.reset();
  };
  return (
    <>
      <div className="page-head">
        <h1>Import roster</h1>
      </div>
      <p>
        Upload <code>people.csv</code> (<code>uni, email, legal_name, role</code>) and/or <code>groups.csv</code> (
        <code>group_name, member_emails, ta_email, project_title</code>; separate member emails with semicolons). Importing again updates people by email and groups by name.
      </p>
      <div className="inline-fields" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '1rem' }}>
        <div className="card">
          <label htmlFor="pcsv">people.csv</label>
          <input id="pcsv" type="file" accept=".csv,text/csv" onChange={readFile(setPeopleCsv)} />
          {peopleCsv && (
            <p className="muted" style={{ margin: '0.5rem 0 0' }}>
              {peopleCsv.trim().split('\n').length - 1} rows
            </p>
          )}
        </div>
        <div className="card" style={{ marginTop: 0 }}>
          <label htmlFor="gcsv">groups.csv</label>
          <input id="gcsv" type="file" accept=".csv,text/csv" onChange={readFile(setGroupsCsv)} />
          {groupsCsv && (
            <p className="muted" style={{ margin: '0.5rem 0 0' }}>
              {groupsCsv.trim().split('\n').length - 1} rows
            </p>
          )}
        </div>
      </div>
      <div className="row" style={{ marginTop: '1rem' }}>
        <button type="button" onClick={doPreview} disabled={!peopleCsv && !groupsCsv}>
          Preview
        </button>
      </div>
      {preview && (
        <div className="section">
          <h2>Preview</h2>
          <p>
            {preview.people.length} people, {preview.groups.length} groups.
          </p>
          {preview.errors.length > 0 && (
            <div className="error-box" role="alert">
              <strong>{preview.errors.length} problems. Fix the CSV files, then preview again. Nothing has been saved.</strong>
              <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.2rem' }}>
                {preview.errors.slice(0, 50).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
              {preview.errors.length > 50 && <p>…and {preview.errors.length - 50} more.</p>}
            </div>
          )}
          {preview.warnings.length > 0 && (
            <ul className="muted">
              {preview.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
          {preview.errors.length === 0 && (
            <>
              <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto', marginBottom: '1rem' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Group</th>
                      <th>Members</th>
                      <th>TA</th>
                      <th>Project</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.groups.slice(0, 200).map((g) => (
                      <tr key={g.group_name}>
                        <td>{g.group_name}</td>
                        <td style={{ fontSize: '0.85rem' }}>{g.member_emails.join(', ')}</td>
                        <td style={{ fontSize: '0.85rem' }}>{g.ta_email}</td>
                        <td>{g.project_title}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ConfirmButton
                label="Import"
                className="primary"
                title="Import roster?"
                body={
                  <p>
                    Adds or updates <strong>{preview.people.length} people</strong> and <strong>{preview.groups.length} groups</strong>.
                    Listed groups get exactly the listed members and TA.
                  </p>
                }
                confirmLabel="Import"
                onConfirm={() => run.mutateAsync()}
              />
              {run.isSuccess && (
                <p className="ok-text">
                  Imported {run.data.people} people and {run.data.groups} groups.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
