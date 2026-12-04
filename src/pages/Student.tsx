import { Link } from 'react-router-dom';
import { useSubject } from '../lib/auth';
import { useAvailability, useGroupPeople, useMeeting, useStudentGroup, useWindow } from '../lib/queries';
import { AvailabilityEditor } from '../components/AvailabilityEditor';
import { CalendarButtons, ChangeBanner, MeetingStatusLine, toCalendarMeeting } from '../components/MeetingInfo';
import { SubmissionsPanel } from '../components/Submissions';
import { Thread } from '../components/Thread';
import { Empty, ErrorMsg, Loading } from '../components/ui';
import type { Group } from '../lib/types';

/** Shared loader: the student's group, or a written-out empty state. */
function WithGroup({ children }: { children: (g: Group) => React.ReactNode }) {
  const s = useSubject();
  const q = useStudentGroup(s.email);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorMsg error={q.error} />;
  if (!q.data) return <Empty>Your group hasn't been added yet. Check back later or ask a head TA.</Empty>;
  return <>{children(q.data)}</>;
}

export function StudentHome() {
  return <WithGroup>{(g) => <HomeCard group={g} />}</WithGroup>;
}

function HomeCard({ group }: { group: Group }) {
  const subject = useSubject();
  const peopleQ = useGroupPeople(group.id);
  const winQ = useWindow(group.id);
  const availQ = useAvailability(winQ.data?.id);
  const meetQ = useMeeting(group.id);
  if (peopleQ.isLoading || winQ.isLoading || meetQ.isLoading || (winQ.data && availQ.isLoading)) return <Loading />;
  const err = peopleQ.error ?? winQ.error ?? meetQ.error ?? availQ.error;
  if (err) return <ErrorMsg error={err} />;
  const people = peopleQ.data ?? [];
  const members = people.filter((p) => p.kind === 'student');
  const tas = people.filter((p) => p.kind === 'ta');
  const meeting = meetQ.data?.meeting ?? null;
  const cal = meeting ? toCalendarMeeting(meeting, group.name, people) : null;
  const filledByMe = (availQ.data ?? []).some((r) => r.user_id === subject.profileId);
  return (
    <>
      {meeting && cal && <ChangeBanner meeting={meeting} lastChange={meetQ.data?.lastChange ?? null} cal={cal} subject={subject} />}
      <div className="page-head">
        <h1>{group.name}</h1>
        {group.project_title && <span className="muted">{group.project_title}</span>}
      </div>
      <div className="card stack">
        <MeetingStatusLine window={winQ.data} meeting={meeting} filledByMe={filledByMe} />
        {cal && <CalendarButtons cal={cal} />}
        {!meeting && winQ.data && !filledByMe && (
          <Link to="/availability" className="btn primary" style={{ alignSelf: 'flex-start' }}>
            Fill in availability
          </Link>
        )}
      </div>
      <div className="card">
        <dl className="kv">
          <dt>Members</dt>
          <dd>
            {members.map((m, i) => (
              <span key={m.email}>
                {i > 0 && ', '}
                {m.display_name}
                {m.pronouns && <span className="faint"> ({m.pronouns})</span>}
                {m.email === subject.email && <span className="faint"> (you)</span>}
              </span>
            ))}
          </dd>
          <dt>TA</dt>
          <dd>
            {tas.length === 0
              ? 'Not assigned yet'
              : tas.map((t) => (
                  <div key={t.email}>
                    {t.display_name} · <a href={`mailto:${t.contact_email}`}>{t.contact_email}</a>
                  </div>
                ))}
          </dd>
        </dl>
      </div>
    </>
  );
}

export function StudentAvailability() {
  return <WithGroup>{(g) => <AvailabilityPage group={g} />}</WithGroup>;
}

/** The student availability page. Also shown on a group's page to staff who are members of that group. */
export function AvailabilityPage({ group, heading = true }: { group: Group; heading?: boolean }) {
  const subject = useSubject();
  const winQ = useWindow(group.id);
  const availQ = useAvailability(winQ.data?.id);
  const peopleQ = useGroupPeople(group.id);
  if (winQ.isLoading || availQ.isLoading || peopleQ.isLoading) return <Loading />;
  if (winQ.error || availQ.error || peopleQ.error) return <ErrorMsg error={winQ.error ?? availQ.error ?? peopleQ.error} />;
  const w = winQ.data;
  if (!w) return <Empty>Your TA hasn't posted review times yet.</Empty>;
  const filled = new Set((availQ.data ?? []).map((r) => r.user_id));
  const students = (peopleQ.data ?? []).filter((p) => p.kind === 'student');
  return (
    <>
      {heading && (
        <div className="page-head">
          <h1>Availability</h1>
        </div>
      )}
      <div className="grid-2">
        <AvailabilityEditor window={w} rows={availQ.data ?? []} subject={subject} canEditWhenClosed={false} />
        <aside>
          <h3>Availability from your group</h3>
          <ul style={{ paddingLeft: '1.1rem', margin: 0 }}>
            {students.map((s) => (
              <li key={s.email}>
                {s.display_name} — {s.profile_id && filled.has(s.profile_id) ? 'done' : <span className="muted">not yet</span>}
              </li>
            ))}
          </ul>
          <p className="muted" style={{ fontSize: '0.85rem', marginTop: '1rem' }}>
            Reviews last {w.meeting_minutes} minutes. Location: {w.default_location}.
          </p>
        </aside>
      </div>
    </>
  );
}

export function StudentSubmissions() {
  return (
    <WithGroup>
      {(g) => (
        <>
          <div className="page-head">
            <h1>Files for your TA</h1>
          </div>
          <SubmissionsWithPeople groupId={g.id} canUpload />
        </>
      )}
    </WithGroup>
  );
}

function SubmissionsWithPeople({ groupId, canUpload }: { groupId: string; canUpload: boolean }) {
  const subject = useSubject();
  const peopleQ = useGroupPeople(groupId);
  return <SubmissionsPanel groupId={groupId} people={peopleQ.data ?? []} subject={subject} canUpload={canUpload} />;
}

export function StudentThread() {
  const subject = useSubject();
  return (
    <WithGroup>
      {(g) => (
        <>
          <div className="page-head">
            <h1>Group thread</h1>
          </div>
          <ThreadWithPeople groupId={g.id} subjectEmail={subject.email} />
        </>
      )}
    </WithGroup>
  );
}

function ThreadWithPeople({ groupId }: { groupId: string; subjectEmail: string }) {
  const subject = useSubject();
  const peopleQ = useGroupPeople(groupId);
  return <Thread groupId={groupId} people={peopleQ.data ?? []} subject={subject} />;
}
