import { Link } from 'react-router-dom';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AvailabilityGrid } from './AvailabilityGrid';
import { CalendarButtons, toCalendarMeeting } from './MeetingInfo';
import { ConfirmButton, Empty, ErrorMsg, Loading } from './ui';
import { bestSlots, buildGrid, heat, isoKey, type Person } from '../lib/slots';
import { busySlots, useAvailability, useMeeting, useTaAvailability, useTaGroupsSchedule, useWindow } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { fmtDateTime, fmtRange, fromNyInput, toNyInput } from '../lib/time';
import type { Group, GroupPerson, Meeting } from '../lib/types';
import type { Subject } from '../lib/auth';
import { confirmationEmail, nudgeEmail, reminderEmail } from '../lib/email';
import { EmailButton } from './EmailButton';

/** Staff view of a group's scheduling: heatmap, best options, set/change/lock the meeting. */
export function GroupSchedule({ group, people, subject }: { group: Group; people: GroupPerson[]; subject: Subject }) {
  const qc = useQueryClient();
  const winQ = useWindow(group.id);
  const w = winQ.data;
  const availQ = useAvailability(w?.id);
  const meetQ = useMeeting(group.id);
  const meeting = meetQ.data?.meeting ?? null;
  const [selected, setSelected] = useState<string | null>(null);

  const grid = useMemo(() => (w ? buildGrid(w) : null), [w]);
  const persons: Person[] = useMemo(
    () => people.filter((p) => p.profile_id).map((p) => ({ id: p.profile_id!, name: p.display_name, kind: p.kind })),
    [people],
  );
  const tas = useMemo(() => people.filter((p) => p.kind === 'ta'), [people]);
  const taIds = useMemo(() => tas.filter((p) => p.profile_id).map((p) => p.profile_id!), [tas]);
  const taEmails = useMemo(() => tas.map((p) => p.email), [tas]);
  // The TA's own availability (Profile page) counts in every group they TA.
  const taAvailQ = useTaAvailability(taIds);
  // Other groups of this group's TA(s): their meetings show red here.
  const taSchedQ = useTaGroupsSchedule(taEmails);
  const freeByUser = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const r of availQ.data ?? []) {
      const s = m.get(r.user_id) ?? new Set<string>();
      s.add(isoKey(r.slot_start));
      m.set(r.user_id, s);
    }
    for (const [uid, slots] of taAvailQ.data ?? []) {
      const s = m.get(uid) ?? new Set<string>();
      for (const k of slots) s.add(k);
      m.set(uid, s);
    }
    return m;
  }, [availQ.data, taAvailQ.data]);
  const studentTotal = people.filter((p) => p.kind === 'student').length;
  const busy = useMemo(
    () =>
      grid && w
        ? busySlots(
            grid.slots.flat(),
            w.slot_minutes,
            (taSchedQ.data?.meetings ?? []).filter((m) => m.group_id !== group.id),
          )
        : undefined,
    [grid, w, taSchedQ.data, group.id],
  );
  // A TA with another group's meeting at that time isn't free for this one.
  const freeAdj = useMemo(() => {
    if (!busy?.size) return freeByUser;
    const m = new Map(freeByUser);
    for (const id of taIds) {
      const s = m.get(id);
      if (s) m.set(id, new Set([...s].filter((k) => !busy.has(k))));
    }
    return m;
  }, [freeByUser, busy, taIds]);
  const h = useMemo(() => heat(persons, freeAdj), [persons, freeAdj]);
  const everyone = useMemo(() => {
    const s = new Set<string>();
    for (const [slot, names] of h.students) if (names.length === studentTotal && (h.tas.get(slot)?.length ?? 0) > 0) s.add(slot);
    return s;
  }, [h, studentTotal]);
  // The chosen meeting time, shown blue on the grid.
  const meetingSlots = useMemo(
    () =>
      grid && w && meeting
        ? new Set(busySlots(grid.slots.flat(), w.slot_minutes, [{ ...meeting, group_id: group.id, group_name: group.name }]).keys())
        : undefined,
    [grid, w, meeting, group.id, group.name],
  );
  const best = useMemo(() => (grid && w ? bestSlots(grid, w, persons, freeAdj, 6) : []), [grid, w, persons, freeAdj]);

  const setOpen = useMutation({
    mutationFn: async (value: boolean) => must(await supabase.rpc('set_window_open', { gid: group.id, value })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['window', group.id] });
      qc.invalidateQueries({ queryKey: ['allWindows'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });

  if (winQ.isLoading || meetQ.isLoading || (w && availQ.isLoading) || taAvailQ.isLoading || taSchedQ.isLoading) return <Loading />;
  if (winQ.error || meetQ.error || availQ.error || taAvailQ.error || taSchedQ.error)
    return <ErrorMsg error={winQ.error ?? meetQ.error ?? availQ.error ?? taAvailQ.error ?? taSchedQ.error} />;
  if (!w || !grid) return <Empty>No availability window for this group yet. A head TA creates windows on the Windows page.</Empty>;

  const open = new Date(w.closes_at) > new Date() || w.reopened;
  const filled = people.filter((p) => p.kind === 'student' && p.profile_id && freeByUser.has(p.profile_id));
  const missing = people.filter((p) => p.kind === 'student' && !(p.profile_id && freeByUser.has(p.profile_id)));
  const selStudents = selected ? (h.students.get(selected) ?? []) : [];
  const selTas = selected ? (h.tas.get(selected) ?? []) : [];
  const canAct = !subject.readOnly;

  return (
    <div className="stack">
      <MeetingAlerts group={group} people={people} subject={subject} meeting={meeting} />
      {meeting ? (
        <MeetingCard group={group} people={people} subject={subject} meeting={meeting} />
      ) : (
        <p className="muted">Pick a time below to schedule this review.</p>
      )}

      <div className="grid-2">
        <div className="stack">
          <div className="spread">
            <h3 style={{ margin: 0 }}>Group availability</h3>
            <span className="muted">
              {filled.length}/{studentTotal} students filled in
            </span>
          </div>
          {availQ.isLoading ? (
            <Loading />
          ) : (
            <AvailabilityGrid
              grid={grid}
              mode="heat"
              heat={{ ...h, studentTotal }}
              selected={selected}
              onSelect={setSelected}
              everyone={everyone}
              busy={busy}
              meeting={meetingSlots}
            />
          )}
          <div className="legend">
            <span>
              <span className="sw" style={{ background: 'hsl(135,35%,80%)' }} />
              Some free
            </span>
            <span>
              <span className="sw" style={{ background: 'hsl(135,35%,37%)' }} />
              All students free
            </span>
            <span>
              <span className="sw" style={{ boxShadow: 'inset 0 0 0 2px #1d4a27' }} />
              All students and a TA
            </span>
            <span>
              <span className="sw" style={{ background: '#bfd4fb', boxShadow: 'inset 0 0 0 2px #2563eb' }} />
              Selected
            </span>
            {meeting && (
              <span>
                <span className="sw" style={{ background: '#2563eb' }} />
                Meeting time
              </span>
            )}
            <span>
              <span className="sw" style={{ background: '#e58f8f' }} />
              TA has another group's meeting
            </span>
            <span>Numbers: students free; "+T" means the TA is free.</span>
          </div>
        </div>

        <aside className="stack">
          {selected && (
            <div className="card">
              <h3>{fmtDateTime(selected)}</h3>
              <p style={{ margin: 0 }}>
                Students free ({selStudents.length}/{studentTotal}): {selStudents.join(', ') || 'none'}
              </p>
              <p>TA: {selTas.length ? 'free' : 'not free'}</p>
              {canAct && (
                <SetTimeForm
                  key={selected}
                  group={group}
                  start={selected}
                  defaultMinutes={w.meeting_minutes}
                  defaultLocation={meeting?.location ?? w.default_location}
                  existing={!!meeting}
                />
              )}
            </div>
          )}
          <div>
            <h3>Times that work best</h3>
            {best.length === 0 ? (
              <Empty>No time works for everyone yet.</Empty>
            ) : (
              <ol style={{ paddingLeft: '1.2rem', margin: 0 }}>
                {best.map((b) => (
                  <li key={b.start} style={{ marginBottom: '0.35rem' }}>
                    <button type="button" className="link" onClick={() => setSelected(b.start)}>
                      {b.label}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div>
            <h3>Still waiting on</h3>
            {missing.length === 0 ? (
              <p className="muted">Everyone has shared their availability.</p>
            ) : (
              <>
                <p style={{ marginBottom: 6 }}>{missing.map((p) => p.display_name).join(', ')}</p>
                {canAct && (
                  <EmailButton
                    label="Nudge students"
                    email={nudgeEmail(w.closes_at)}
                    recipients={missing.map((p) => ({ name: p.display_name, email: p.contact_email || p.email }))}
                  />
                )}
              </>
            )}
          </div>
          <div>
            <h3>Availability window</h3>
            <p style={{ marginBottom: 6 }}>
              {open ? 'Open' : 'Closed'} · due {fmtDateTime(w.closes_at)}
              {w.reopened && (
                <span className="tag accent" style={{ marginLeft: 6 }}>
                  Reopened
                </span>
              )}
            </p>
            {canAct &&
              (open ? (
                <ConfirmButton
                  label="Close now"
                  title="Close availability for this group?"
                  body={<p>Students in {group.name} can no longer change their availability. You can reopen it later.</p>}
                  confirmLabel="Close now"
                  onConfirm={() => setOpen.mutateAsync(false)}
                />
              ) : (
                <ConfirmButton
                  label="Reopen"
                  title="Reopen availability for this group?"
                  body={<p>Students in {group.name} can change their availability again until you close it.</p>}
                  confirmLabel="Reopen"
                  onConfirm={() => setOpen.mutateAsync(true)}
                />
              ))}
          </div>
        </aside>
      </div>

      {subject.role === 'ta' && (
        <p className="muted">
          Set your own availability for all your groups on your <Link to="/profile">Profile</Link> page.
        </p>
      )}
    </div>
  );
}

function SetTimeForm({
  group,
  start,
  defaultMinutes,
  defaultLocation,
  existing,
}: {
  group: Group;
  start: string;
  defaultMinutes: number;
  defaultLocation: string;
  existing: boolean;
}) {
  const qc = useQueryClient();
  const [startInput, setStartInput] = useState(toNyInput(start));
  const [minutes, setMinutes] = useState(defaultMinutes);
  const [location, setLocation] = useState(defaultLocation);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      const s = fromNyInput(startInput);
      const e = new Date(s.getTime() + minutes * 60000);
      return must(
        await supabase.rpc('set_meeting_time', {
          gid: group.id,
          p_starts: s.toISOString(),
          p_ends: e.toISOString(),
          p_location: location,
          p_reason: existing ? reason : null,
        }),
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['meeting', group.id] });
      qc.invalidateQueries({ queryKey: ['taGroupsSchedule'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      qc.invalidateQueries({ queryKey: ['meetingStatus'] });
    },
  });
  const body = (
    <>
      <div className="field">
        <label htmlFor="mt-start">Start (Eastern)</label>
        <input id="mt-start" type="datetime-local" value={startInput} onChange={(e) => setStartInput(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="mt-len">Length (minutes)</label>
        <input id="mt-len" type="number" min={15} max={240} step={5} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
      </div>
      <div className="field">
        <label htmlFor="mt-loc">Location</label>
        <input id="mt-loc" type="text" value={location} onChange={(e) => setLocation(e.target.value)} />
      </div>
      {existing && (
        <div className="field">
          <label htmlFor="mt-reason">Reason for the change (required)</label>
          <input id="mt-reason" type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="hint">Members see a banner with this reason until they dismiss it.</div>
        </div>
      )}
    </>
  );
  if (!existing) {
    return (
      <div>
        {body}
        <button
          type="button"
          className="primary"
          onClick={() => save.mutate()}
          disabled={save.isPending || !startInput || !location.trim()}
        >
          Set time
        </button>
        <ErrorMsg error={save.error} />
        {save.isSuccess && <p className="ok-text">Meeting set and locked.</p>}
      </div>
    );
  }
  return (
    <div>
      {body}
      <ConfirmButton
        label="Change time"
        className="primary"
        title="Change the meeting time?"
        body={
          <p>
            The meeting moves to{' '}
            <strong>
              {startInput ? fmtRange(fromNyInput(startInput), new Date(fromNyInput(startInput).getTime() + minutes * 60000)) : '—'}
            </strong>{' '}
            at {location}. Every member sees a yellow banner until they dismiss it, and the change is logged.
          </p>
        }
        confirmLabel="Change time"
        disabled={!reason.trim() || !startInput}
        onConfirm={() => save.mutateAsync()}
      />
      {save.isSuccess && <p className="ok-text">Time changed.</p>}
    </div>
  );
}

/** The scheduled meeting: time, place, lock/delete, calendar, and the confirmation and reminder emails. Shown on Overview and Schedule. */
export function MeetingCard({
  group,
  people,
  subject,
  meeting,
}: {
  group: Group;
  people: GroupPerson[];
  subject: Subject;
  meeting: Meeting;
}) {
  const qc = useQueryClient();
  const canAct = !subject.readOnly;
  const del = useMutation({
    mutationFn: async () => must(await supabase.rpc('delete_meeting', { gid: group.id })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['meeting', group.id] });
      qc.invalidateQueries({ queryKey: ['taGroupsSchedule'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      qc.invalidateQueries({ queryKey: ['meetingStatus'] });
    },
  });
  const lock = useMutation({
    mutationFn: async (value: boolean) => must(await supabase.rpc('set_meeting_locked', { gid: group.id, value })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['meeting', group.id] }),
  });

  return (
    <div className="card">
      <div className="spread">
        <div>
          <h3 style={{ marginBottom: 4 }}>
            {fmtRange(meeting.starts_at, meeting.ends_at)}
            {meeting.locked ? (
              <span className="tag ok" style={{ marginLeft: 8 }}>
                Locked
              </span>
            ) : (
              <span className="tag warn" style={{ marginLeft: 8 }}>
                Tentative
              </span>
            )}
          </h3>
          <div className="muted">{meeting.location}</div>
        </div>
        {canAct && (
          <div className="row">
            <button type="button" onClick={() => lock.mutate(!meeting.locked)} disabled={lock.isPending}>
              {meeting.locked ? 'Unlock (mark tentative)' : 'Lock'}
            </button>
            <ConfirmButton
              label="Delete"
              danger
              title="Delete the meeting time?"
              body={
                <p>
                  The group goes back to having no meeting time ({fmtRange(meeting.starts_at, meeting.ends_at)} is removed). You can pick a
                  new slot afterwards.
                </p>
              }
              confirmLabel="Delete"
              onConfirm={() => del.mutateAsync()}
            />
          </div>
        )}
      </div>
      <div style={{ marginTop: '0.75rem' }}>
        {/* Staff: the Google Calendar event comes with the group's students as guests (their roster email). */}
        <CalendarButtons
          cal={{
            ...toCalendarMeeting(meeting, group.name, people),
            guests: canAct ? people.filter((p) => p.kind === 'student').map((p) => p.email) : undefined,
          }}
        />
      </div>
      {canAct && (
        <div style={{ marginTop: '0.75rem' }}>
          <div className="stack" style={{ gap: '0.6rem' }}>
            <EmailSent kind="confirmation" key={`c.${meeting.id}.${meeting.version}`} meeting={meeting} group={group} people={people} />
            <EmailSent kind="reminder" key={`r.${meeting.id}.${meeting.version}`} meeting={meeting} group={group} people={people} />
          </div>
        </div>
      )}
      <ErrorMsg error={lock.error ?? del.error} />
    </div>
  );
}

const DAY_MS = 24 * 3600 * 1000;

/** Which email a scheduled meeting still needs: the reminder within 24 hours of it, otherwise the confirmation. */
export function emailDue(
  m: Pick<Meeting, 'starts_at' | 'version' | 'confirmation_sent_version' | 'reminder_sent_version'>,
  now: number,
): 'reminder' | 'confirmation' | null {
  const left = new Date(m.starts_at).getTime() - now;
  if (left <= 0) return null;
  if (left <= DAY_MS) return m.reminder_sent_version === m.version ? null : 'reminder';
  return m.confirmation_sent_version === m.version ? null : 'confirmation';
}

/** Banners on a group's Overview and Schedule: no meeting yet, or an email still to send (with the button). */
export function MeetingAlerts({
  group,
  people,
  subject,
  meeting,
  scheduleLink = false,
}: {
  group: Group;
  people: GroupPerson[];
  subject: Subject;
  meeting: Meeting | null;
  /** Overview: link to the Schedule tab to pick a time. */
  scheduleLink?: boolean;
}) {
  const now = useNow();
  if (!meeting)
    return (
      <div className="banner amber" role="status">
        <span>
          <strong>No meeting scheduled yet.</strong> {scheduleLink ? 'Pick a time for this group’s code review.' : 'Pick a time below.'}
        </span>
        {scheduleLink && (
          <Link className="btn primary" to={`/groups/${group.id}/schedule`}>
            Schedule meeting
          </Link>
        )}
      </div>
    );
  const due = emailDue(meeting, now);
  if (!due) return null;
  return (
    <div className="banner error" role="alert">
      <span>
        {due === 'reminder' ? (
          <>
            <strong>Send the reminder email.</strong> This review is in under 24 hours ({fmtRange(meeting.starts_at, meeting.ends_at)}).
          </>
        ) : (
          <>
            <strong>Send the confirmation email.</strong> Students haven’t been sent the confirmation for{' '}
            {fmtRange(meeting.starts_at, meeting.ends_at)} yet.
          </>
        )}
      </span>
      {!subject.readOnly && (
        <EmailSent kind={due} meeting={meeting} group={group} people={people} buttonOnly key={`${due}.${meeting.version}`} />
      )}
    </div>
  );
}

/** The current time, updated every minute (for "within 24 hours" checks). */
export function useNow(everyMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

const EMAILS = {
  confirmation: {
    label: 'Send confirmation email',
    tick: 'Confirmation email sent',
    rpc: 'set_confirmation_sent',
    build: confirmationEmail,
    version: (m: Meeting) => m.confirmation_sent_version,
    at: (m: Meeting) => m.confirmation_sent_at,
    by: (m: Meeting) => m.confirmation_sent_by,
  },
  reminder: {
    label: 'Send reminder email (12–24 hours before)',
    tick: 'Reminder email sent',
    rpc: 'set_reminder_sent',
    build: reminderEmail,
    version: (m: Meeting) => m.reminder_sent_version,
    at: (m: Meeting) => m.reminder_sent_at,
    by: (m: Meeting) => m.reminder_sent_by,
  },
} as const;

/**
 * Template email button plus its "… email sent" tick, shared with the group's other TAs and admins. The tick
 * sets itself when the Gmail draft is opened, and only counts for the current meeting version, so changing
 * the time or place clears it.
 */
function EmailSent({
  kind,
  meeting,
  group,
  people,
  buttonOnly = false,
}: {
  kind: keyof typeof EMAILS;
  meeting: Meeting;
  group: Group;
  people: GroupPerson[];
  /** Just the button (it still ticks "sent" when the draft opens), for the banner. */
  buttonOnly?: boolean;
}) {
  const cfg = EMAILS[kind];
  const qc = useQueryClient();
  const [auto, setAuto] = useState(false);
  const sentOnServer = cfg.version(meeting) === meeting.version;
  const mark = useMutation({
    mutationFn: async (value: boolean) => must(await supabase.rpc(cfg.rpc, { gid: group.id, value })),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['meeting', group.id] });
      qc.invalidateQueries({ queryKey: ['meetingStatus'] });
    },
  });
  const recipients = people.filter((p) => p.kind === 'student').map((p) => ({ name: p.display_name, email: p.contact_email || p.email }));
  if (buttonOnly)
    return (
      <EmailButton
        label={cfg.label.replace(/ \(.*\)$/, '')}
        email={cfg.build(meeting)}
        recipients={recipients}
        onOpened={() => mark.mutate(true)}
      />
    );
  // Show the click right away; fall back to the server once it answers.
  const sent = mark.isPending ? !!mark.variables : sentOnServer;
  const by = people.find((p) => p.profile_id && p.profile_id === cfg.by(meeting))?.display_name;
  const at = cfg.at(meeting);
  const set = (v: boolean, automatic = false) => {
    setAuto(automatic && v);
    mark.mutate(v);
  };
  return (
    <div className="stack" style={{ gap: '0.35rem' }}>
      <div className="row" style={{ alignItems: 'center', gap: '0.75rem' }}>
        <EmailButton label={cfg.label} email={cfg.build(meeting)} recipients={recipients} onOpened={() => set(true, true)} />
        <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', fontWeight: 400, margin: 0 }}>
          <input
            type="checkbox"
            checked={sent}
            disabled={mark.isPending}
            onChange={(e) => set(e.target.checked)}
            style={{ width: 'auto' }}
          />
          {cfg.tick}
        </label>
        {sent && !auto && sentOnServer && at && (
          <span className="faint" style={{ fontSize: '0.8rem' }}>
            Marked {by ? `by ${by} ` : ''}
            {fmtDateTime(at)}
          </span>
        )}
      </div>
      {sent && auto && (
        <span className="faint" style={{ fontSize: '0.8rem' }}>
          Ticked when you opened the draft. Please double-check, and untick it if you didn't send it.
        </span>
      )}
      <ErrorMsg error={mark.error} />
    </div>
  );
}
