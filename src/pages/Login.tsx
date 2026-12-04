import { useState } from 'react';
import { configured, passwordLoginEnabled, supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';

/** sessionStorage key: where to go once signed in (the page the link pointed at). */
export const AFTER_LOGIN = 'hub.afterLogin';

const NOT_ON_ROSTER = "This account isn't on the ENGI 1006 roster. Sign in with your Columbia or Barnard email, or contact a head TA.";

export function Login() {
  const { authError, profileError, session, signOut } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const google = async () => {
    setErr(null);
    const here = window.location.pathname + window.location.search;
    if (here !== '/') sessionStorage.setItem(AFTER_LOGIN, here);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin, queryParams: { prompt: 'select_account' } },
    });
    if (error) setErr(error.message);
  };

  const withPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    if (error) setErr(/database error/i.test(error.message) ? NOT_ON_ROSTER : error.message);
  };

  const rosterProblem = authError === 'NOT_ON_ROSTER' || profileError === 'NOT_ON_ROSTER';
  const shown = rosterProblem ? NOT_ON_ROSTER : (err ?? (authError || profileError));

  return (
    <div className="center-page">
      <h1>ENGI 1006 Final Project Hub</h1>
      {!configured && (
        <div className="error-box" role="alert" style={{ marginBottom: '1rem' }}>
          Supabase isn't configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see README).
        </div>
      )}
      {shown && (
        <div className="error-box" role="alert" style={{ marginBottom: '1rem' }}>
          {shown}
        </div>
      )}
      {session && rosterProblem ? (
        <button type="button" onClick={() => signOut()}>
          Sign out and try another account
        </button>
      ) : (
        <button type="button" className="primary" onClick={google} style={{ width: '100%', justifyContent: 'center', padding: '0.6rem' }}>
          Sign in with Google
        </button>
      )}
      <p className="faint" style={{ fontSize: '0.8rem', marginTop: '0.75rem' }}>
        Use your Columbia/Barnard Google account. <a href="/privacy">Privacy</a>
      </p>
      {passwordLoginEnabled && (
        <form onSubmit={withPassword} style={{ marginTop: '2rem' }} className="card">
          <h2>Sign in with a password</h2>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pw">Password</label>
            <input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <button type="submit" disabled={busy || !email || !password}>
            Sign in
          </button>
        </form>
      )}
    </div>
  );
}
