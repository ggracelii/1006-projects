import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { must, supabase } from './supabase';
import type { Profile, Role } from './types';

/**
 * Whose view the screens render: the signed-in user, or (admin "View as") someone else.
 * actingAs: the server treats the admin as this person (they can do everything that person can).
 * readOnly: fallback for people who haven't signed in yet (no account to act as): look only.
 */
export interface Subject {
  email: string;
  profileId: string | null;
  role: Role;
  name: string;
  readOnly: boolean;
  actingAs: boolean;
}

type ViewAsTarget = Omit<Subject, 'readOnly' | 'actingAs'>;

interface AuthState {
  loading: boolean;
  session: Session | null;
  /** The profile the screens use: the person acted as, else the signed-in user. */
  profile: Profile | null;
  /** The signed-in user's own profile. */
  realProfile: Profile | null;
  profileError: string | null;
  authError: string | null;
  subject: Subject | null;
  viewAs: (s: ViewAsTarget | null) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

/** Supabase returns sign-up trigger failures in the redirect URL. */
function readAuthErrorFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const desc = params.get('error_description') ?? hash.get('error_description');
  const err = params.get('error') ?? hash.get('error');
  if (!err && !desc) return null;
  window.history.replaceState(null, '', window.location.pathname);
  if (/database error|NOT_ON_ROSTER/i.test(desc ?? '')) return 'NOT_ON_ROSTER';
  return desc ?? err;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [authError] = useState(readAuthErrorFromUrl);
  const [lookOnly, setLookOnly] = useState<ViewAsTarget | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setSessionLoading(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const uid = session?.user.id;
  const profileQ = useQuery({
    queryKey: ['me', uid],
    enabled: !!uid,
    queryFn: async () =>
      must(await supabase.rpc('whoami')) as { self: Profile | null; acting_as: Profile | null },
  });

  const realProfile = profileQ.data?.self ?? null;
  const actingAs = realProfile?.role === 'admin' ? (profileQ.data?.acting_as ?? null) : null;
  const value = useMemo<AuthState>(() => {
    const profile = actingAs ?? realProfile;
    const toSubject = (p: Profile, acting: boolean): Subject => ({
      email: p.email,
      profileId: p.id,
      role: p.role,
      name: p.preferred_name || p.email,
      readOnly: false,
      actingAs: acting,
    });
    const subject: Subject | null = actingAs
      ? toSubject(actingAs, true)
      : lookOnly && realProfile?.role === 'admin'
        ? { ...lookOnly, readOnly: true, actingAs: false }
        : realProfile
          ? toSubject(realProfile, false)
          : null;
    // Switching who the server thinks we are: drop every cached query.
    const resetCache = async () => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      await qc.invalidateQueries({ queryKey: ['me'] });
    };
    return {
      loading: sessionLoading || (!!uid && profileQ.isLoading),
      session,
      profile,
      realProfile,
      profileError: profileQ.error ? profileQ.error.message : uid && profileQ.isSuccess && !realProfile ? 'NOT_ON_ROSTER' : null,
      authError,
      subject,
      viewAs: async (t) => {
        if (t?.profileId) {
          must(await supabase.rpc('start_acting_as', { target_email: t.email }));
          setLookOnly(null);
        } else if (t) {
          // Not signed in yet: no account to act as, so show their screens read-only.
          must(await supabase.rpc('log_view_as', { target_email: t.email }));
          setLookOnly(t);
        } else {
          must(await supabase.rpc('stop_acting_as'));
          setLookOnly(null);
        }
        await resetCache();
      },
      signOut: async () => {
        setLookOnly(null);
        if (actingAs) await supabase.rpc('stop_acting_as');
        await supabase.auth.signOut();
        qc.clear();
      },
    };
  }, [session, sessionLoading, uid, realProfile, actingAs, profileQ.isLoading, profileQ.error, profileQ.isSuccess, authError, lookOnly, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

/** The subject whose screens are shown. Only call under a signed-in route. */
export function useSubject(): Subject {
  const { subject } = useAuth();
  if (!subject) throw new Error('No subject');
  return subject;
}
