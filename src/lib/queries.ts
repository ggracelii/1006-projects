// Data hooks. Every query runs under the signed-in user's RLS.
import { useQuery } from '@tanstack/react-query';
import { fetchAll, must, supabase } from './supabase';
import type { AvailabilityWindow, Group, GroupPerson, Meeting, MeetingChange, OverviewRow, Submission } from './types';
import type { RubricItem, ScoreRow } from './grading';

/** The student's group (by email; works for admin "View as" too). */
export function useStudentGroup(email: string) {
  return useQuery({
    queryKey: ['studentGroup', email],
    queryFn: async () => {
      const m = must(await supabase.from('group_members').select('group_id').eq('email', email).maybeSingle());
      if (!m) return null;
      return must(await supabase.from('groups').select('*').eq('id', m.group_id).single()) as Group;
    },
  });
}

export function useGroup(groupId: string | undefined) {
  return useQuery({
    queryKey: ['group', groupId],
    enabled: !!groupId,
    queryFn: async () => must(await supabase.from('groups').select('*').eq('id', groupId!).single()) as Group,
  });
}

export function useGroupPeople(groupId: string | undefined) {
  return useQuery({
    queryKey: ['groupPeople', groupId],
    enabled: !!groupId,
    queryFn: async () => must(await supabase.rpc('group_people', { gid: groupId })) as GroupPerson[],
  });
}

export function useWindow(groupId: string | undefined) {
  return useQuery({
    queryKey: ['window', groupId],
    enabled: !!groupId,
    queryFn: async () =>
      must(await supabase.from('availability_windows').select('*').eq('group_id', groupId!).maybeSingle()) as AvailabilityWindow | null,
  });
}

export function useAvailability(windowId: string | undefined) {
  return useQuery({
    queryKey: ['availability', windowId],
    enabled: !!windowId,
    queryFn: async () =>
      must(await supabase.from('availability').select('user_id, slot_start').eq('window_id', windowId!)) as {
        user_id: string;
        slot_start: string;
      }[],
  });
}

export function useMeeting(groupId: string | undefined) {
  return useQuery({
    queryKey: ['meeting', groupId],
    enabled: !!groupId,
    queryFn: async () => {
      const meeting = must(await supabase.from('meetings').select('*').eq('group_id', groupId!).maybeSingle()) as Meeting | null;
      if (!meeting) return { meeting: null, lastChange: null };
      const lastChange = must(
        await supabase
          .from('meeting_changes')
          .select('*')
          .eq('meeting_id', meeting.id)
          .order('version', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ) as MeetingChange | null;
      return { meeting, lastChange };
    },
  });
}

export function useMeetingSeen(meetingId: string | undefined, profileId: string | null) {
  return useQuery({
    queryKey: ['meetingSeen', meetingId, profileId],
    enabled: !!meetingId && !!profileId,
    queryFn: async () => {
      const row = must(
        await supabase.from('meeting_seen').select('version').eq('meeting_id', meetingId!).eq('user_id', profileId!).maybeSingle(),
      ) as { version: number } | null;
      return row?.version ?? 0;
    },
  });
}

export function useSubmissions(groupId: string | undefined) {
  return useQuery({
    queryKey: ['submissions', groupId],
    enabled: !!groupId,
    queryFn: async () =>
      must(
        await supabase.from('submissions').select('*').eq('group_id', groupId!).order('created_at', { ascending: false }),
      ) as Submission[],
  });
}

export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: async () =>
      must(await supabase.from('settings').select('*').single()) as { submission_due_at: string | null; rubric_unlocked: boolean },
  });
}

export function useOverview() {
  return useQuery({
    queryKey: ['overview'],
    queryFn: async () => must(await supabase.rpc('staff_group_overview')) as OverviewRow[],
  });
}

export function useRubric() {
  return useQuery({
    queryKey: ['rubric'],
    queryFn: async () => must(await supabase.from('rubric_items').select('*').order('sort')) as RubricItem[],
  });
}

export function useScoreSheet(groupId: string | undefined) {
  return useQuery({
    queryKey: ['sheet', groupId],
    enabled: !!groupId,
    queryFn: async () => {
      const sheet = must(await supabase.from('score_sheets').select('*').eq('group_id', groupId!).maybeSingle()) as {
        id: string;
        status: 'draft' | 'submitted';
        submitted_at: string | null;
        incomplete: boolean;
        no_shows: string[];
      } | null;
      if (!sheet) return { sheet: null, scores: [] as ScoreRow[], comments: [] as { student_email: string | null; body: string }[] };
      const scores = must(await supabase.from('scores').select('*').eq('sheet_id', sheet.id)) as ScoreRow[];
      const comments = must(await supabase.from('sheet_comments').select('student_email, body').eq('sheet_id', sheet.id)) as {
        student_email: string | null;
        body: string;
      }[];
      return { sheet, scores, comments };
    },
  });
}

export function useUnread() {
  return useQuery({
    queryKey: ['unread'],
    refetchInterval: 60000,
    queryFn: async () => {
      const rows = must(await supabase.rpc('my_unread')) as { group_id: string; unread: number }[];
      return new Map(rows.map((r) => [r.group_id, r.unread]));
    },
  });
}

/** TAs' own (profile-level) availability: slot ISO keys per TA profile id. Staff only (RLS). */
export function useTaAvailability(taIds: string[]) {
  return useQuery({
    queryKey: ['taAvailability', [...taIds].sort()],
    enabled: taIds.length > 0,
    queryFn: async () => {
      const rows = must(await supabase.from('ta_availability').select('user_id, slot_start').in('user_id', taIds)) as {
        user_id: string;
        slot_start: string;
      }[];
      const m = new Map<string, Set<string>>();
      for (const r of rows) {
        const s = m.get(r.user_id) ?? new Set<string>();
        s.add(new Date(r.slot_start).toISOString());
        m.set(r.user_id, s);
      }
      return m;
    },
  });
}

export interface TaMeeting {
  group_id: string;
  group_name: string;
  starts_at: string;
  ends_at: string;
}

/** Meetings (and windows) of every group these TAs are assigned to. */
export function useTaGroupsSchedule(taEmails: string[]) {
  return useQuery({
    queryKey: ['taGroupsSchedule', [...taEmails].sort()],
    enabled: taEmails.length > 0,
    queryFn: async () => {
      const asg = must(await supabase.from('ta_assignments').select('group_id').in('ta_email', taEmails)) as { group_id: string }[];
      const ids = [...new Set(asg.map((a) => a.group_id))];
      if (!ids.length) return { meetings: [] as TaMeeting[], windows: [] as AvailabilityWindow[] };
      const meetings = must(
        await supabase.from('meetings').select('group_id, starts_at, ends_at, groups(name)').in('group_id', ids),
      ) as unknown as { group_id: string; starts_at: string; ends_at: string; groups: { name: string } | null }[];
      const windows = must(await supabase.from('availability_windows').select('*').in('group_id', ids)) as AvailabilityWindow[];
      return {
        meetings: meetings.map((m) => ({
          group_id: m.group_id,
          group_name: m.groups?.name ?? 'Another group',
          starts_at: m.starts_at,
          ends_at: m.ends_at,
        })),
        windows,
      };
    },
  });
}

/** Grid slots that overlap one of these meetings → label ("Group 012 meeting"). */
export function busySlots(slots: string[], slotMinutes: number, meetings: TaMeeting[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const slot of slots) {
    const a = new Date(slot).getTime();
    const b = a + slotMinutes * 60000;
    const hit = meetings.find((m) => new Date(m.starts_at).getTime() < b && new Date(m.ends_at).getTime() > a);
    if (hit) out.set(slot, `${hit.group_name} meeting`);
  }
  return out;
}

/** Every meeting the user can see, with the email ticks, for the "to do" banners on My groups and Dashboard. */
export function useMeetingStatus() {
  return useQuery({
    queryKey: ['meetingStatus'],
    queryFn: async () =>
      await fetchAll<
        Pick<Meeting, 'group_id' | 'starts_at' | 'ends_at' | 'version' | 'confirmation_sent_version' | 'reminder_sent_version'>
      >('meetings', 'group_id,starts_at,ends_at,version,confirmation_sent_version,reminder_sent_version'),
  });
}
