export type Role = 'student' | 'ta' | 'admin';

export interface Profile {
  id: string;
  email: string;
  role: Role;
  preferred_name: string | null;
  contact_email: string | null;
  pronouns: string | null;
  profile_checked: boolean;
}

export interface Group {
  id: string;
  name: string;
  project_title: string | null;
}

export interface GroupPerson {
  email: string;
  kind: 'student' | 'ta';
  profile_id: string | null;
  display_name: string;
  contact_email: string;
  pronouns: string | null;
  uni: string | null;
  legal_name: string | null;
}

export interface AvailabilityWindow {
  id: string;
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
}

export interface Meeting {
  id: string;
  group_id: string;
  starts_at: string;
  ends_at: string;
  location: string;
  locked: boolean;
  version: number;
  updated_at: string;
  /** Meeting version the "confirmation email sent" tick was set on; it counts only while this equals `version`. */
  confirmation_sent_version: number | null;
  confirmation_sent_at: string | null;
  confirmation_sent_by: string | null;
  reminder_sent_version: number | null;
  reminder_sent_at: string | null;
  reminder_sent_by: string | null;
}

export interface MeetingChange {
  id: number;
  meeting_id: string;
  version: number;
  old_starts: string;
  old_ends: string;
  new_starts: string;
  new_ends: string;
  reason: string;
  changed_at: string;
}

export interface Submission {
  id: string;
  group_id: string;
  uploaded_by: string | null;
  storage_path: string | null;
  filename: string | null;
  size_bytes: number | null;
  repo_url: string | null;
  note: string | null;
  created_at: string;
}

export interface OverviewRow {
  group_id: string;
  name: string;
  project_title: string | null;
  members: { email: string; name: string; uni: string }[];
  tas: { email: string; name: string }[];
  member_count: number;
  filled_count: number;
  window_closes_at: string | null;
  window_reopened: boolean | null;
  meeting_starts: string | null;
  meeting_ends: string | null;
  meeting_locked: boolean | null;
  meeting_location: string | null;
  submission_count: number;
  last_submission_at: string | null;
  sheet_status: 'not_started' | 'draft' | 'submitted';
  written_total: number | null;
  review_total: number | null;
}

export interface Message {
  id: string;
  group_id: string;
  author: string;
  body: string;
  created_at: string;
  edited_at: string | null;
}
