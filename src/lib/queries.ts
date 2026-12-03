// Data hooks. Every query runs under the signed-in user's RLS.
import { useQuery } from '@tanstack/react-query';
import { must, supabase } from './supabase';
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
