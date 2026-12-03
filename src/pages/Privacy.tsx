import { Link } from 'react-router-dom';

/** Public page (no sign-in needed). Google's OAuth consent screen links here. */
export function Privacy() {
  return (
    <main style={{ maxWidth: 720 }}>
      <h1>Privacy</h1>
      <p className="muted">ENGI 1006 Final Project Hub · last updated December 2, 2026</p>

      <p>
        This site is an internal tool for the ENGI 1006 final project code reviews at Columbia University. Only students, TAs and
        instructors on the course roster can sign in.
      </p>

      <h2>What we store</h2>
      <ul>
        <li>From the course roster: your name, UNI, university email address and role (student, TA or admin).</li>
        <li>
          From Google sign-in: your email address, and the name and profile picture Google reports. We only ask Google for your basic
          profile and email (<code>openid</code>, <code>email</code>, <code>profile</code>); we can't see your mail, files or
          calendar.
        </li>
        <li>What you enter: display name, pronouns, contact email, availability, files and links you upload, and group thread messages.</li>
        <li>For staff use: meeting times, rubric scores and grading comments, and a log of staff actions.</li>
      </ul>

      <h2>Who can see it</h2>
      <ul>
        <li>Students see their own group: members' names, the meeting, uploaded files and the thread. Students never see scores.</li>
        <li>TAs see the groups they are assigned to, including scores they enter.</li>
        <li>Instructors and head TAs (admins) can see everything, to run the course.</li>
      </ul>
      <p>
        We don't sell or share your data, run ads, or use analytics or tracking cookies. The site doesn't send email. Data is stored
        with Supabase (database, sign-in and file storage, in the US) and the site is served by Vercel, which keeps standard request
        logs.
      </p>

      <h2>How long we keep it</h2>
      <p>
        Scores are exported for course grading. After final grades are submitted, course staff export a copy for the course record and
        delete student data from the site.
      </p>

      <h2>Questions</h2>
      <p>Contact the ENGI 1006 head TAs or the instructor through the usual course channels.</p>

      <p>
        <Link to="/">Back to the hub</Link>
      </p>
    </main>
  );
}
