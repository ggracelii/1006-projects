import { useMutation, useQueryClient } from '@tanstack/react-query';
import { downloadIcs, googleCalendarUrl, type CalendarMeeting } from '../lib/calendar';
import { must, SITE_URL, supabase } from '../lib/supabase';
import { fmtDateTime, fmtRange, relative } from '../lib/time';
import type { AvailabilityWindow, GroupPerson, Meeting, MeetingChange } from '../lib/types';
import { useMeetingSeen } from '../lib/queries';
import type { Subject } from '../lib/auth';

export function toCalendarMeeting(meeting: Meeting, groupName: string, people: GroupPerson[]): CalendarMeeting {
  return {
    id: meeting.id,
    version: meeting.version,
    starts_at: meeting.starts_at,
    ends_at: meeting.ends_at,
    location: meeting.location,
    groupName,
    members: people.filter((p) => p.kind === 'student').map((p) => p.display_name),
    ta:
      people
        .filter((p) => p.kind === 'ta')
        .map((p) => p.display_name)
        .join(', ') || 'TBD',
    siteUrl: SITE_URL,
    updatedAt: meeting.updated_at,
  };
}

export function CalendarButtons({ cal }: { cal: CalendarMeeting }) {
  return (
    <div className="row">
      <a className="btn" href={googleCalendarUrl(cal)} target="_blank" rel="noopener noreferrer">
        {cal.guests?.length ? `Create Google Calendar invite (${cal.guests.length} students)` : 'Add to Google Calendar'}
      </a>
      <button type="button" onClick={() => downloadIcs(cal)}>
        Download .ics
      </button>
    </div>
  );
}

/** One-line status: fill in → waiting → meeting. */
export function MeetingStatusLine({
  window: w,
  meeting,
  filledByMe,
}: {
  window: AvailabilityWindow | null | undefined;
  meeting: Meeting | null | undefined;
  filledByMe: boolean;
}) {
  if (meeting) {
    return (
      <p style={{ margin: 0 }}>
        <strong>Meeting: {fmtRange(meeting.starts_at, meeting.ends_at)}</strong>, {meeting.location}
        {!meeting.locked && (
          <span className="tag warn" style={{ marginLeft: '0.5rem' }}>
            Tentative
          </span>
        )}
      </p>
    );
  }
  if (!w)
    return (
      <p className="muted" style={{ margin: 0 }}>
        Your TA hasn't posted review times yet.
      </p>
    );
  const open = new Date(w.closes_at) > new Date() || w.reopened;
  if (open && !filledByMe) {
    return (
      <p style={{ margin: 0 }}>
        Fill in your availability by <strong>{fmtDateTime(w.closes_at)}</strong> <span className="muted">({relative(w.closes_at)})</span>.
      </p>
    );
  }
  return <p style={{ margin: 0 }}>Your TA will set the meeting time soon.</p>;
}

/** Yellow banner after a time change, until the member dismisses it. */
export function ChangeBanner({
  meeting,
  lastChange,
  cal,
  subject,
}: {
  meeting: Meeting;
  lastChange: MeetingChange | null;
  cal: CalendarMeeting;
  subject: Subject;
}) {
  const qc = useQueryClient();
  const seen = useMeetingSeen(meeting.id, subject.profileId);
  const dismiss = useMutation({
    mutationFn: async () =>
      must(await supabase.from('meeting_seen').upsert({ user_id: subject.profileId, meeting_id: meeting.id, version: meeting.version })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['meetingSeen', meeting.id] }),
  });
  if (!lastChange || lastChange.version !== meeting.version || seen.isLoading) return null;
  if ((seen.data ?? 0) >= meeting.version) return null;
  return (
    <div className="banner amber" role="status">
      <div>
        <strong>
          Your meeting moved from {fmtDateTime(lastChange.old_starts)} to {fmtDateTime(lastChange.new_starts)}.
        </strong>{' '}
        Update your calendar.
        <div style={{ fontSize: '0.85rem', marginTop: '0.2rem' }}>Reason: {lastChange.reason}</div>
      </div>
      <div className="row">
        <CalendarButtons cal={cal} />
        {!subject.readOnly && subject.profileId && (
          <button type="button" onClick={() => dismiss.mutate()} disabled={dismiss.isPending}>
            Dismiss
          </button>
        )}
      </div>
    </div>
  );
}
