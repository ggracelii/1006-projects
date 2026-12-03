import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { must, supabase } from './supabase';
import type { Profile, Role } from './types';

/** Whose view the screens render: the signed-in user, or (admin "View as") someone else, read-only. */
export interface Subject {
  email: string;
  profileId: string | null;
  role: Role;
  name: string;
  readOnly: boolean;
}

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  profileError: string | null;
  authError: string | null;
  subject: Subject | null;
  viewAs: (s: Omit<Subject, 'readOnly'> | null) => void;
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
  const [viewAsSubject, setViewAs] = useState<Omit<Subject, 'readOnly'> | null>(null);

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
    queryFn: async () => must(await supabase.from('profiles').select('*').eq('id', uid!).maybeSingle()) as Profile | null,
  });

  const profile = profileQ.data ?? null;
  const value = useMemo<AuthState>(() => {
    const self: Subject | null = profile
      ? { email: profile.email, profileId: profile.id, role: profile.role, name: profile.preferred_name || profile.email, readOnly: false }
      : null;
    return {
      loading: sessionLoading || (!!uid && profileQ.isLoading),
      session,
      profile,
      profileError: profileQ.error ? profileQ.error.message : uid && profileQ.isSuccess && !profile ? 'NOT_ON_ROSTER' : null,
      authError,
      subject: viewAsSubject && profile?.role === 'admin' ? { ...viewAsSubject, readOnly: true } : self,
      viewAs: setViewAs,
      signOut: async () => {
        setViewAs(null);
        await supabase.auth.signOut();
        qc.clear();
      },
    };
  }, [session, sessionLoading, uid, profile, profileQ.isLoading, profileQ.error, profileQ.isSuccess, authError, viewAsSubject, qc]);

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
