-- Teachers College students sign in with @tc.columbia.edu accounts.
alter table public.roster drop constraint roster_email_check;
alter table public.roster add constraint roster_email_check
  check (email = lower(email) and email ~ '^[^@\s]+@(columbia|barnard|tc\.columbia)\.edu$');
comment on table public.roster is 'Allowlist. Imported before anyone logs in. Only columbia.edu, barnard.edu and tc.columbia.edu addresses.';
