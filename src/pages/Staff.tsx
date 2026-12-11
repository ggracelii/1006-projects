import { useMemo, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSubject } from '../lib/auth';
import { useGroup, useGroupPeople, useMeeting, useOverview, useWindow } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { fmtDateTime } from '../lib/time';
import type { GroupPerson, Group } from '../lib/types';
import { GroupSchedule, MeetingAlerts, MeetingCard } from '../components/GroupSchedule';
import { GroupTable, nextAction } from '../components/GroupTable';
import { ScoreSheet } from '../components/ScoreSheet';
import { SubmissionsPanel } from '../components/Submissions';
import { Thread } from '../components/Thread';
import { ConfirmButton, Empty, ErrorMsg, Loading } from '../components/ui';
import { useUnread } from '../lib/queries';
import { AvailabilityPage } from './Student';
import { isTestGroup, testGroupNote } from '../lib/groups';
import { NudgeAll } from '../components/NudgeAll';
import { ActionBanners } from '../components/ActionBanners';

/** TA home: one row per assigned group, sorted by next action needed. */
export function MyGroups() {
  const subject = useSubject();
  const q = useOverview();
  // The RPC returns every group for admins, so narrow to the subject's own groups when an admin
  // is "viewing as" a TA, or is a head TA who also TAs groups.
  const narrow = subject.readOnly || subject.role === 'admin';
  const rows = useMemo(
    () =>
      [...(q.data ?? [])]
        .filter((r) => !narrow || r.tas.some((t) => t.email === subject.email))
        .sort((a, b) => nextAction(a).rank - nextAction(b).rank || a.name.localeCompare(b.name)),
    [q.data, narrow, subject.email],
  );
  return (
    <>
      <div className="page-head">
        <h1>My groups</h1>
        {q.data && (
          <span className="muted">
            {rows.filter((r) => !isTestGroup(r.name)).length} groups
            {rows.some((r) => isTestGroup(r.name)) && (
              <span className="faint" style={{ fontSize: '0.8rem' }}>
                {' '}
                + {testGroupNote(rows.filter((r) => isTestGroup(r.name)).length)}
              </span>
            )}
          </span>
        )}
      </div>
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorMsg error={q.error} />
      ) : rows.length === 0 ? (
        <Empty>
          {subject.role === 'admin' ? "You aren't the TA for any groups." : 'No groups assigned to you yet. A head TA will add them.'}
        </Empty>
      ) : (
        <>
          <ActionBanners rows={rows} />
          {!subject.readOnly && <NudgeAll rows={rows} />}
          <GroupTable rows={rows} defaultSort={{ key: 'meeting', dir: 'asc' }} />
        </>
      )}
    </>
  );
}

/** Group page for TAs and admins: Overview · Schedule · Files · Grading · Thread. */
export function GroupPage() {
  const { groupId } = useParams();
  const subject = useSubject();
  const groupQ = useGroup(groupId);
  const peopleQ = useGroupPeople(groupId);
  const unread = useUnread();
  if (groupQ.isLoading || peopleQ.isLoading) return <Loading />;
  if (groupQ.error) return <Empty>This group doesn't exist or isn't one of yours.</Empty>;
  const group = groupQ.data!;
  const people = peopleQ.data ?? [];
  const n = unread.data?.get(group.id) ?? 0;
  const base = `/groups/${group.id}`;
  // Staff who are also listed as members (e.g. a test group) fill in availability like a student.
  const isMember = people.some((p) => p.kind === 'student' && p.email === subject.email);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="muted" style={{ fontSize: '0.85rem' }}>
            <Link to={subject.role === 'admin' ? '/admin/groups' : '/'}>{subject.role === 'admin' ? 'Groups' : 'My groups'}</Link> /
          </div>
          <h1 style={{ margin: 0 }}>{group.name}</h1>
          {group.project_title && <div className="muted">{group.project_title}</div>}
        </div>
      </div>
      <nav className="tabs" aria-label="Group sections">
        <NavLink to={base} end>
          Overview
        </NavLink>
        <NavLink to={`${base}/schedule`}>Schedule</NavLink>
        {isMember && <NavLink to={`${base}/my-availability`}>My availability</NavLink>}
        <NavLink to={`${base}/submissions`}>Files</NavLink>
        <NavLink to={`${base}/grading`}>Grading</NavLink>
        <NavLink to={`${base}/thread`}>Thread{n > 0 && ` (${n})`}</NavLink>
      </nav>
      <ErrorMsg error={peopleQ.error} />
      <Routes>
        <Route index element={<GroupOverview group={group} people={people} />} />
        <Route path="schedule" element={<GroupSchedule group={group} people={people} subject={subject} />} />
        {isMember && <Route path="my-availability" element={<AvailabilityPage group={group} heading={false} />} />}
        <Route
          path="submissions"
          element={<SubmissionsPanel groupId={group.id} people={people} subject={subject} canUpload={subject.role === 'admin'} />}
        />
        <Route path="grading" element={<ScoreSheet group={group} people={people} subject={subject} />} />
        <Route path="thread" element={<Thread groupId={group.id} people={people} subject={subject} />} />
        <Route path="*" element={<Navigate to={base} replace />} />
      </Routes>
    </>
  );
}

function GroupOverview({ group, people }: { group: Group; people: GroupPerson[] }) {
  const subject = useSubject();
  const winQ = useWindow(group.id);
  const meetQ = useMeeting(group.id);
  const meeting = meetQ.data?.meeting ?? null;
  const students = people.filter((p) => p.kind === 'student');
  const tas = people.filter((p) => p.kind === 'ta');
  return (
    <div className="stack">
      {meetQ.data && <MeetingAlerts group={group} people={people} subject={subject} meeting={meeting} scheduleLink />}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>UNI</th>
              <th>Legal name</th>
              <th>Contact</th>
              <th>Signed in</th>
            </tr>
          </thead>
          <tbody>
            {students.map((p) => (
              <tr key={p.email}>
                <td>
                  {p.display_name}
                  {p.pronouns && <span className="faint"> ({p.pronouns})</span>}
                </td>
                <td className="mono">{p.uni}</td>
                <td>{p.legal_name}</td>
                <td>
                  <a href={`mailto:${p.contact_email}`}>{p.contact_email}</a>
                </td>
                <td>{p.profile_id ? 'Yes' : <span className="muted">Not yet</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="kv" style={{ marginTop: '0.75rem' }}>
        <dt>TA</dt>
        <dd>{tas.map((t) => t.display_name).join(', ') || 'None'}</dd>
        <dt>Availability</dt>
        <dd>
          {winQ.data
            ? `${winQ.data.reopened ? 'Reopened' : new Date(winQ.data.closes_at) > new Date() ? 'Open' : 'Closed'} · fill-by ${fmtDateTime(winQ.data.closes_at)}`
            : 'No window yet'}
        </dd>
        {!meeting && (
          <>
            <dt>Meeting</dt>
            <dd>{meetQ.isLoading ? '…' : 'Not set'}</dd>
          </>
        )}
      </dl>
      <ErrorMsg error={meetQ.error} />
      {meeting && <MeetingCard group={group} people={people} subject={subject} meeting={meeting} />}
      {subject.role === 'admin' && !subject.readOnly && <AdminGroupTools group={group} people={people} />}
    </div>
  );
}

/** Admin: move a student to another group, reassign the TA, rename. */
function AdminGroupTools({ group, people }: { group: Group; people: GroupPerson[] }) {
  const qc = useQueryClient();
  const groupsQ = useQuery({
    queryKey: ['allGroups'],
    queryFn: async () => must(await supabase.from('groups').select('id,name').order('name')) as { id: string; name: string }[],
  });
  const tasQ = useQuery({
    queryKey: ['rosterStaff'],
    queryFn: async () =>
      must(await supabase.from('roster').select('email,legal_name,role').in('role', ['ta', 'admin']).order('legal_name')) as {
        email: string;
        legal_name: string;
      }[],
  });
  const students = people.filter((p) => p.kind === 'student');
  const currentTa = people.find((p) => p.kind === 'ta')?.email ?? '';
  const [moveEmail, setMoveEmail] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const [ta, setTa] = useState(currentTa);
  const [addEmail, setAddEmail] = useState('');
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['groupPeople'] });
    qc.invalidateQueries({ queryKey: ['overview'] });
    qc.invalidateQueries({ queryKey: ['studentGroup'] });
  };
  const add = useMutation({
    mutationFn: async () => {
      const e = addEmail.trim().toLowerCase();
      must(await supabase.from('group_members').upsert({ group_id: group.id, email: e }, { onConflict: 'email' }));
    },
    onSuccess: () => {
      setAddEmail('');
      invalidate();
    },
  });
  const toName = groupsQ.data?.find((g) => g.id === moveTo)?.name;
  const moveName = students.find((s) => s.email === moveEmail)?.display_name;
  return (
    <div className="section">
      <h2>Manage</h2>
      <div className="inline-fields" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '1rem' }}>
        <div className="card">
          <h3>Move a student</h3>
          <div className="field">
            <label htmlFor="mv-who">Student</label>
            <select id="mv-who" value={moveEmail} onChange={(e) => setMoveEmail(e.target.value)}>
              <option value="">Choose…</option>
              {students.map((s) => (
                <option key={s.email} value={s.email}>
                  {s.display_name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="mv-to">To group</label>
            <select id="mv-to" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">Choose…</option>
              {groupsQ.data
                ?.filter((g) => g.id !== group.id)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
            </select>
          </div>
          <ConfirmButton
            label="Move"
            title="Move student?"
            body={
              <p>
                Move <strong>{moveName}</strong> from {group.name} to <strong>{toName}</strong>. Their availability stays with their
                account; scores on this group's sheet for them remain until edited.
              </p>
            }
            confirmLabel="Move"
            disabled={!moveEmail || !moveTo}
            onConfirm={async () => {
              must(await supabase.from('group_members').update({ group_id: moveTo }).eq('email', moveEmail));
              invalidate();
            }}
          />
        </div>
        <div className="card">
          <h3>Reassign TA</h3>
          <div className="field">
            <label htmlFor="ta-sel">TA</label>
            <select id="ta-sel" value={ta} onChange={(e) => setTa(e.target.value)}>
              <option value="">Choose…</option>
              {tasQ.data?.map((t) => (
                <option key={t.email} value={t.email}>
                  {t.legal_name} ({t.email})
                </option>
              ))}
            </select>
          </div>
          <ConfirmButton
            label="Reassign"
            title="Reassign TA?"
            body={
              <p>
                {group.name} will be assigned to <strong>{ta}</strong>
                {currentTa && <> instead of {currentTa}</>}. The previous TA loses access to this group.
              </p>
            }
            confirmLabel="Reassign"
            disabled={!ta || ta === currentTa}
            onConfirm={async () => {
              must(await supabase.from('ta_assignments').upsert({ group_id: group.id, ta_email: ta }));
              must(await supabase.from('ta_assignments').delete().eq('group_id', group.id).neq('ta_email', ta));
              invalidate();
            }}
          />
        </div>
        <div className="card">
          <h3>Add a student</h3>
          <div className="field">
            <label htmlFor="add-email">Email (must be on the roster)</label>
            <input id="add-email" type="email" value={addEmail} onChange={(e) => setAddEmail(e.target.value)} />
            <div className="hint">If they're in another group, they're moved here.</div>
          </div>
          <button type="button" onClick={() => add.mutate()} disabled={!addEmail.trim() || add.isPending}>
            Add
          </button>
          <ErrorMsg error={add.error} />
        </div>
      </div>
      {students.length > 0 && (
        <div style={{ marginTop: '1rem' }}>
          {students.map((s) => (
            <span key={s.email} style={{ marginRight: '1rem' }}>
              <ConfirmButton
                label={`Remove ${s.display_name}`}
                danger
                title="Remove from group?"
                body={
                  <p>
                    Remove <strong>{s.display_name}</strong> from {group.name}. They stay on the roster but won't be in any group.
                  </p>
                }
                confirmLabel="Remove"
                onConfirm={async () => {
                  must(await supabase.from('group_members').delete().eq('email', s.email).eq('group_id', group.id));
                  invalidate();
                }}
              />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
