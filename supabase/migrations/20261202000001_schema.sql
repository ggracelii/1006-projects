-- ENGI 1006 Final Project Hub — core schema.
-- All timestamps are UTC (timestamptz); the app shows them in America/New_York.
-- Emails are stored lowercase everywhere (enforced by check constraints).

create extension if not exists pgcrypto;

-- ───────────────────────── People ─────────────────────────

create table public.roster (
  email      text primary key check (email = lower(email) and email ~ '^[^@\s]+@(columbia|barnard)\.edu$'),
  uni        text unique not null,
  legal_name text not null,
  role       text not null check (role in ('student', 'ta', 'admin'))
);
comment on table public.roster is 'Allowlist. Imported before anyone logs in. Only columbia.edu and barnard.edu addresses.';

create table public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  email          text unique not null references public.roster (email) on update cascade,
  role           text not null check (role in ('student', 'ta', 'admin')),
  preferred_name text check (preferred_name is null or length(preferred_name) <= 80),
  contact_email  text check (contact_email is null or contact_email ~ '^[^@\s]+@[^@\s]+$'),
  pronouns       text check (pronouns is null or length(pronouns) <= 40),
  profile_checked boolean not null default false,  -- first-visit profile screen seen
  created_at     timestamptz not null default now()
);
comment on column public.profiles.role is 'Copied from roster on first login and kept in sync by trigger. Only admins change it.';

-- ───────────────────────── Groups ─────────────────────────

create table public.groups (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  project_title text,
  created_at    timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  email    text not null references public.roster (email) on update cascade on delete cascade,
  primary key (group_id, email)
);
-- A student is in at most one group.
create unique index group_members_one_group on public.group_members (email);

create table public.ta_assignments (
  group_id uuid not null references public.groups (id) on delete cascade,
  ta_email text not null references public.roster (email) on update cascade on delete cascade,
  primary key (group_id, ta_email)
);
create index ta_assignments_ta on public.ta_assignments (ta_email);

-- ───────────────────────── Settings (singleton) ─────────────────────────

create table public.settings (
  id                bool primary key default true check (id),
  submission_due_at timestamptz,
  rubric_unlocked   boolean not null default false  -- admin override: allow rubric edits after scores exist
);
insert into public.settings (id) values (true);

-- ───────────────────────── Scheduling ─────────────────────────

create table public.availability_windows (
  id               uuid primary key default gen_random_uuid(),
  group_id         uuid not null unique references public.groups (id) on delete cascade,
  start_date       date not null,
  end_date         date not null,
  day_start        time not null default '09:00',
  day_end          time not null default '21:00',
  slot_minutes     int not null default 15 check (slot_minutes in (15, 30, 60)),
  meeting_minutes  int not null default 30 check (meeting_minutes between 15 and 240),
  default_location text not null default 'CS@CU SLC in Schermerhorn',
  closes_at        timestamptz not null,
  reopened         boolean not null default false,
  check (end_date >= start_date and end_date - start_date <= 31),
  check (day_end > day_start),
  check (meeting_minutes % slot_minutes = 0)
);

create table public.availability (
  window_id  uuid not null references public.availability_windows (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  slot_start timestamptz not null,
  primary key (window_id, user_id, slot_start)
);

create table public.meetings (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null unique references public.groups (id) on delete cascade,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  location   text not null,
  locked     boolean not null default true,
  version    int not null default 1,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

-- One row per time change; drives the yellow "your meeting moved" banner.
create table public.meeting_changes (
  id          bigserial primary key,
  meeting_id  uuid not null references public.meetings (id) on delete cascade,
  version     int not null,
  old_starts  timestamptz not null,
  old_ends    timestamptz not null,
  new_starts  timestamptz not null,
  new_ends    timestamptz not null,
  reason      text not null,
  changed_by  uuid references public.profiles (id) on delete set null,
  changed_at  timestamptz not null default now()
);

-- Highest meeting version each user has dismissed the banner for.
create table public.meeting_seen (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  version    int not null,
  primary key (user_id, meeting_id)
);

-- ───────────────────────── Submissions ─────────────────────────
-- Files live in the private Storage bucket 'submissions' at '<group_id>/<uuid>-<filename>'.

create table public.submissions (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.groups (id) on delete cascade,
  uploaded_by  uuid references public.profiles (id) on delete set null,
  storage_path text unique,
  filename     text,
  size_bytes   int check (size_bytes is null or size_bytes between 0 and 10485760),
  repo_url     text check (repo_url is null or repo_url ~ '^https://github\.com/'),
  note         text check (note is null or length(note) <= 2000),
  created_at   timestamptz not null default now(),
  check (storage_path is not null or repo_url is not null),
  check (filename is null or lower(filename) ~ '\.(ipynb|py|zip|pdf|md|csv)$'),
  check (storage_path is null or storage_path like group_id::text || '/%')
);
create index submissions_group on public.submissions (group_id);

-- ───────────────────────── Grading (staff only) ─────────────────────────

create table public.rubric_items (
  id          uuid primary key default gen_random_uuid(),
  section     text not null check (section in ('written_code', 'code_review')),
  title       text not null,
  description text,
  max_points  numeric not null check (max_points > 0),
  sort        int not null default 0
);

create table public.score_sheets (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null unique references public.groups (id) on delete cascade,
  status       text not null default 'draft' check (status in ('draft', 'submitted')),
  submitted_at timestamptz,
  submitted_by uuid references public.profiles (id) on delete set null
);

create table public.scores (
  id             uuid primary key default gen_random_uuid(),
  sheet_id       uuid not null references public.score_sheets (id) on delete cascade,
  rubric_item_id uuid not null references public.rubric_items (id) on delete cascade,
  student_email  text references public.roster (email) on update cascade on delete cascade, -- null for written_code items
  points         numeric check (points is null or points >= 0),
  comment        text,
  updated_by     uuid references public.profiles (id) on delete set null,
  updated_at     timestamptz not null default now(),
  constraint scores_unique unique nulls not distinct (sheet_id, rubric_item_id, student_email)
);

-- Overall comment per group (student_email null) and per student.
create table public.sheet_comments (
  id            uuid primary key default gen_random_uuid(),
  sheet_id      uuid not null references public.score_sheets (id) on delete cascade,
  student_email text references public.roster (email) on update cascade on delete cascade,
  body          text not null default '',
  author        uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint sheet_comments_unique unique nulls not distinct (sheet_id, student_email)
);

-- ───────────────────────── Messages (Phase 7) ─────────────────────────

create table public.messages (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  author     uuid not null references public.profiles (id) on delete cascade,
  body       text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  edited_at  timestamptz
);
create index messages_group_time on public.messages (group_id, created_at);

create table public.message_reads (
  group_id     uuid not null references public.groups (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- ───────────────────────── Audit ─────────────────────────

create table public.audit_log (
  id        bigserial primary key,
  actor     uuid,
  action    text not null,
  entity    text not null,
  entity_id text,
  group_id  uuid,
  before    jsonb,
  after     jsonb,
  at        timestamptz not null default now()
);
create index audit_log_at on public.audit_log (at desc);
create index audit_log_group on public.audit_log (group_id);
