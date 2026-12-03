import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { useGroupPeople } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { ErrorMsg } from './ui';

const TEST_GROUP = 'Group 999';

/** Admins only: jump between the test group's profiles (and back) without going through People. */
export function SwitchProfile() {
  const { realProfile, subject, viewAs } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  // Works whoever we're acting as: the test students and test TA can all see their own group.
  const groupQ = useQuery({
    queryKey: ['testGroup'],
    queryFn: async () =>
      must(await supabase.from('groups').select('id').eq('name', TEST_GROUP).maybeSingle()) as { id: string } | null,
  });
  const peopleQ = useGroupPeople(groupQ.data?.id);
  if (realProfile?.role !== 'admin' || !subject) return null;

  const people = (peopleQ.data ?? []).filter((p) => p.profile_id);
  const go = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
      navigate('/');
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>Switch profile</h2>
      <p className="muted" style={{ margin: 0 }}>
        Use the test profiles in {TEST_GROUP.replace(/^group\s+/i, 'group ')} to try the site as a student or TA. Anyone else: People →
        View as.
      </p>
      <div className="stack" style={{ gap: '0.4rem' }}>
        <div className="spread">
          <span>
            {realProfile.preferred_name || realProfile.email} <span className="faint">· admin (you)</span>
          </span>
          {subject.actingAs || subject.readOnly ? (
            <button type="button" className="primary" disabled={!!busy} onClick={() => go('me', () => viewAs(null))}>
              Switch back
            </button>
          ) : (
            <span className="tag">Current</span>
          )}
        </div>
        {people.map((p) => (
          <div className="spread" key={p.email}>
            <span>
              {p.display_name} <span className="faint">· {p.kind === 'ta' ? 'TA' : 'student'}</span>
            </span>
            {subject.email === p.email ? (
              <span className="tag">Current</span>
            ) : (
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  go(p.email, () => viewAs({ email: p.email, profileId: p.profile_id, role: p.kind, name: p.display_name }))
                }
              >
                {busy === p.email ? 'Switching…' : 'Switch'}
              </button>
            )}
          </div>
        ))}
      </div>
      <ErrorMsg error={err ?? groupQ.error ?? peopleQ.error} />
    </div>
  );
}
