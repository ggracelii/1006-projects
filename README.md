# ENGI 1006 Final Project Hub

A small web app for the ENGI 1006 final project code reviews (Dec 12–23, 2026). It covers about 300 students in roughly 100 groups, 15 TAs and 3 admins.

- **Students** see only their own group. They can:
  - fill in a when2meet-style availability grid
  - see the meeting time and add it to their calendar
  - upload notebooks and repo links for their TA to look at during the review (a reference copy, **not** the official project submission)
  - use an optional group thread

  Students never see scores.
- **TAs** see their own groups. For each group they can:
  - set the availability window (days, hours, meeting length, location) and fill-by deadline for all their groups at once or for just some (Windows page)
  - set their own availability once on their Profile page (students never see it); it counts in every group they TA
  - pick a meeting time from a heatmap of everyone's availability, then lock it or delete it. The chosen meeting is solid blue, the clicked slot light blue, and slots where they already have another group's meeting show red
  - open template emails in their own Gmail, students always in Bcc: **Nudge students** (those who haven't entered availability) and **Send confirmation email** (with a "sent" tick shared with the group's other TAs and admins; it clears if the time or place changes). Their My groups page also has **Nudge my students**, covering every one of their groups without a meeting
  - close or reopen one group's availability from that group's scheduling page
  - read notebooks in the browser (read-only; no code runs)
  - grade Gradescope-style (click a level per question, point adjustment, comment per question, overall comments), mark a student no-show or the whole review incomplete, then submit the score sheet
- **Admins** (the 2 head TAs and the professor) can:
  - import the roster and groups from CSV
  - set availability windows in bulk
  - (staff actions are still recorded in the `audit_log` table; there is no page for it, so read it in the Supabase table editor)
  - edit the rubric
  - reassign TAs and move students
  - "View as" any student or TA: the server treats the admin as that person for up to 2 hours, so they can do everything that person can (post, upload, fill in availability); a "Return to admin" button sits in the corner. Things done this way belong to that person; start/stop is in `audit_log` with the real admin. People who haven't signed in yet have no account, so they are shown read-only.
  - export scores to Excel (.xlsx): UNI, TA, review date, one column per rubric item (with adjustments), total, No show, Incomplete
  - Export for Courseworks (.csv): one click downloads a CSV with Courseworks' own student columns (Student, ID, SIS User ID, SIS Login ID, Root Account, Section, stored admin-only in `courseworks_ids`, loaded from a Courseworks Gradebook export) and a new "Final Project Code Review" column from submitted score sheets. If the class list changes, export the Gradebook from Courseworks and use "update the stored Courseworks IDs" under the button.

**Link for students:** <https://engi1006-hub.vercel.app/schedule>. It opens the student's availability page, going through Google sign-in first if needed.

The app doesn't send any email. All times are stored in UTC and displayed in America/New_York.

## Architecture

| Part | What |
| --- | --- |
| Frontend | React 19, Vite, TypeScript, React Router, TanStack Query. A static single-page app. |
| Backend | Supabase: Postgres, Auth (Google), Storage. There is no server code of our own. |
| Security | Row-level security on every table (`supabase/migrations/…_security.sql`). Helper functions live in a `private` schema that the API doesn't expose. Multi-step writes go through RPCs (`…_functions.sql`). |
| Files | A private `submissions` bucket. Files are read through 10-minute signed URLs. Limits: `.ipynb`, `.py`, `.zip`, `.pdf`, `.md` and `.csv` up to 10 MB each, and 20 files per group. |

Sign-up is limited to the roster. A trigger on `auth.users` rejects any account whose email isn't in `roster`, so a stranger with a Google account can't get in.

## Local development

```bash
npm install
cp .env.example .env.local   # then fill in the Supabase URL + anon key
npm run dev
```

Checks:

```bash
npm test          # unit tests (time zones/DST, slot ranking, .ics, CSV, import, notebook parsing)
npm run build     # typecheck + production build
npm run lint
npm run test:db   # RLS test suite against a throwaway local Postgres (see below)
```

`scripts/test-db.sh` needs a local Postgres 15 or newer, found through `psql` or `PGHOST` and friends. The script:

1. Creates a database named `hub_rls_test`.
2. Loads small stand-ins for Supabase's `auth` and `storage` schemas (`supabase/tests/stubs.sql`), then the migrations and the dev seed.
3. Runs `supabase/tests/rls_test.sql`, which signs in as students, TAs and admins and checks what each one can and can't do.
4. Drops the database.

The stubs also create the roles `anon`, `authenticated` and `service_role` (NOLOGIN) on that Postgres cluster, if they don't already exist.

`supabase/seed.sql` is **dev data only**: 300 fake students, `ta01…ta15@columbia.edu`, and `head1`, `head2` and `prof@columbia.edu`. Never load it into the real project.

## Setting up Supabase (when it's time)

Do all of this while signed in as the **course Google account**, not a personal one, so the project survives TA turnover.

1. **Create the project** at <https://supabase.com/dashboard>.
   - Free plan.
   - Region: East US.
   - Save the database password in the course password manager.
2. **Apply the schema.** Use either of these:
   - **CLI (recommended):** install the Supabase CLI, then run the commands below. `supabase init` only adds `supabase/config.toml`; answer no to any prompt that would overwrite existing files. `db push` applies `supabase/migrations/*` in order and does **not** run `seed.sql`.
     ```bash
     supabase init
     ```
     ```bash
     supabase link --project-ref YOUR-PROJECT-REF
     ```
     ```bash
     supabase db push
     ```
   - **Dashboard:** in the SQL editor, paste and run the four files in `supabase/migrations/` in filename order: `…01_schema`, `…02_security`, `…03_functions`, `…04_storage`.

   > **Status (Dec 2, 2026):** the real project `engi1006-hub` (ref `syruwvxdaefsonpvtywu`, East US, org "ENGI 1006") already has migrations 01–14, applied through the SQL editor. If you switch to the CLI later, first run `supabase migration repair --status applied 20261202000001 20261202000002 20261202000003 20261202000004 20261202000005 20261202000006 20261202000007 20261202000008 20261203000009 20261203000010 20261207000011 20261211000012 20261211000013 20261211000014`. Otherwise `db push` will try to apply them again and fail. Apply new migrations with `db push` from then on.

   > **Live (Dec 2, 2026):** <https://engi1006-hub.vercel.app>, a Vercel project `engi1006-hub` (Hobby) that deploys from `grace/hub-build`. Supabase Site URL and redirect URLs point there (plus `http://localhost:5179/**` for dev). The Google OAuth app is published (In production). Email sign-in is off.
3. **Check storage.** Under Storage, a private bucket named `submissions` with a 10 MB limit should exist; migration 04 creates it. If the migration couldn't create it, add it by hand with the same name and settings. The storage policies in 04 apply either way.
4. **Turn on Google sign-in.**
   1. In Google Cloud Console (course account), create a project. Under *OAuth consent screen*, choose External and add the `openid`, `email` and `profile` scopes. Publish the app: test mode only allows listed test users (100 max). The *Publish app* button stays disabled until Branding has an application home page and a privacy policy link on an authorized domain, so publish after the first deploy.
   2. Under *Credentials*, create an OAuth client ID of type Web application. Set *Authorized redirect URI* to `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`.
   3. In Supabase, go to Authentication → Providers → Google. Enable it and paste the client ID and secret.
5. **Set the URLs.** In Authentication → URL Configuration:
   - Set *Site URL* to the production URL (for example `https://engi1006-hub.vercel.app`).
   - Add `http://localhost:5173` and the production URL under *Redirect URLs*. If you want preview deploys to work, also add `https://*-YOUR-VERCEL-SCOPE.vercel.app/**`.
6. **Test sign-in with a real columbia.edu account first.** Columbia's Google Workspace may block third-party OAuth apps. Before you import anyone:
   1. Insert yourself into `roster` from the SQL editor:
      ```sql
      insert into roster (email, uni, legal_name, role) values ('you@columbia.edu', 'abc1234', 'Your Name', 'admin');
      ```
   2. Sign in through the app.
   - If Google shows "access blocked", use the fallback:
     1. Disable Google sign-in.
     2. Enable Email under Providers.
     3. Turn **off** "Confirm email", or keep it on if you'd rather send confirmation links.
     4. Set `VITE_ENABLE_PASSWORD_LOGIN=true` and redeploy.
     5. Create users under Authentication → Users → Add user. The roster check still applies.
7. **Copy the keys.** From Project Settings → API, copy the Project URL and the `anon` public key. These go into the host's environment variables. Never put the `service_role` key in the frontend or in this repo.
8. **Import the roster.** Sign in as an admin and go to Admin → Import. Upload the two CSVs described below, check the preview, then import.
9. **Open the windows.** In Admin → Windows:
   - Set the review dates (Dec 12–23), daily hours and meeting length (20 minutes, on a 20-minute grid).
   - Set the location (default "CS@CU SLC in Schermerhorn") and the availability deadline.
   - Apply to all groups.
10. **Rubric.** The real code review rubric (3.1–3.3, with scoring levels) is in `supabase/rubric.sql`; run it once in the SQL editor while no scores exist. Admins can edit item text and order after scoring starts; scores remain tied to the same item IDs. Scored items cannot be deleted or assigned a max below an existing score.

**Free tier note:** free Supabase projects pause after about a week with no activity. Sign in once a week before December, or expect a one-click "restore" in the dashboard.

## Deploying on Vercel

1. Push this repo to GitHub. Sign in to <https://vercel.com> with the course account and choose **Add New → Project**, then import the repo.
2. Vercel should detect the **Vite** framework preset. Use:
   - Build command `npm run build`
   - Output directory `dist`
   - Install command `npm install`
3. Under **Environment Variables**, add:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_SITE_URL`: the production URL
   - `VITE_ENABLE_PASSWORD_LOGIN`: `false` unless you're using the fallback

   These are baked in at build time, so **redeploy after changing them**.
4. Deploy. `vercel.json` rewrites every path to `index.html`, so deep links like `/groups/…` work on reload.
5. Add the final Vercel URL to Supabase *Site URL* and *Redirect URLs* (step 5 above). Then sign in once to confirm the OAuth round trip.
6. **Publish the Google app.** In Google Auth Platform → Branding:
   - Set *Application home page* to the production URL.
   - Set *Privacy policy link* to `<production URL>/privacy`. This public page needs no sign-in.
   - Add the production host (for example `engi1006-hub.vercel.app`) under *Authorized domains*.

   Save, then go to Audience → *Publish app*. With only the `openid`, `email` and `profile` scopes, Google shouldn't require verification.

**Licensing:** Vercel Hobby is limited to non-commercial use. This is an unpaid course tool, so it qualifies. If that ever changes, the same build runs unchanged on Cloudflare Pages or Netlify: build `npm run build`, output `dist`, same env vars. `public/_redirects` already handles single-page app routing on both.

## Import CSV formats

`people.csv` (one row per person; `role` is `student`, `ta` or `admin`):

```csv
uni,email,legal_name,role
abc1234,abc1234@columbia.edu,Alex B. Chen,student
xyz9876,xyz9876@barnard.edu,Yara Z. Xu,student
ta01,ta01@columbia.edu,Tom Alvarez,ta
```

`groups.csv` (members separated by `;`):

```csv
group_name,member_emails,ta_email,project_title
Group 001,abc1234@columbia.edu;xyz9876@barnard.edu,ta01@columbia.edu,Weather station logger
```

How the import behaves:

- Imports are upserts.
- A group listed in `groups.csv` ends up with exactly the members listed. Those students are moved out of any other group.
- Groups not in the file are left alone.
- Emails must be `@columbia.edu`, `@barnard.edu` or `@tc.columbia.edu`, in lowercase; the import lowercases them for you. Use the address Google sign-in reports (usually `uni@columbia.edu`), not a vanity alias like `first.last@columbia.edu`, or the roster check will block the student.

## Launch checklist

- [ ] Supabase project and Google OAuth client are owned by the course account.
- [ ] Sign-in tested with a real columbia.edu **student** account, not only staff.
- [ ] Roster imported, and every group has a TA. Admin → Groups flags groups with none.
- [ ] Windows set, availability deadline set.
- [x] Rubric final (`supabase/rubric.sql`).
- [ ] One end-to-end test run with a test group:
  1. Students fill in availability.
  2. The TA picks a time and locks it.
  3. A student adds it to Google Calendar and downloads the .ics.
  4. A student uploads a notebook, and the TA opens it.
  5. The TA grades and submits.
  6. An admin exports the scores spreadsheet.
- [ ] Announce the URL to students.
- [ ] After grades are final, export the scores spreadsheet from Admin → Dashboard. Delete student data separately.

## Open questions (from the plan)

- Does Columbia's Google Workspace allow this OAuth app? This decides Google versus password sign-in.
- ~~The exact rubric items and points.~~ Done: `supabase/rubric.sql` (the seed still has a 4-item placeholder for local tests).
- Whether the group thread should be on at launch. It is on, and it's harmless if unused.

## Known limits / not yet verified

- The RLS and RPC suite passes against plain Postgres with stubbed `auth` and `storage`. It has **not** run against a real Supabase project yet.
- Not yet exercised end to end:
  - Google OAuth
  - storage uploads (including `owner_id` and the 1-hour self-delete rule)
  - signed URLs
- The UI has been smoke-tested only in its unconfigured state, the login screen. Every signed-in screen still needs a pass against a real project with seed-like data.
- Updates arrive by polling every 60 seconds (unread counts, thread), not in real time.
- The notebook viewer renders markdown, code and saved outputs. Widgets and JavaScript outputs are not run, on purpose.
