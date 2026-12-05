import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { must, supabase } from '../lib/supabase';
import { ErrorMsg } from '../components/ui';
import { TaAvailability } from '../components/TaAvailability';
import { SwitchProfile } from '../components/SwitchProfile';

/** Profile editor. With `firstVisit`, it's the one-screen check after the first sign-in (skippable). */
export function ProfilePage({ firstVisit = false }: { firstVisit?: boolean }) {
  const { profile, subject } = useAuth();
  const qc = useQueryClient();
  const [preferred, setPreferred] = useState(profile?.preferred_name ?? '');
  const [contact, setContact] = useState(profile?.contact_email ?? profile?.email ?? '');
  const [pronouns, setPronouns] = useState(profile?.pronouns ?? '');
  const save = useMutation({
    mutationFn: async (patch: Record<string, unknown>) => must(await supabase.from('profiles').update(patch).eq('id', profile!.id)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['me'] });
      qc.invalidateQueries({ queryKey: ['groupPeople'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
  if (!profile) return null;
  const dirty =
    (preferred.trim() || null) !== (profile.preferred_name ?? null) ||
    (contact.trim() || null) !== (profile.contact_email ?? profile.email) ||
    (pronouns.trim() || null) !== (profile.pronouns ?? null);
  if (subject?.readOnly)
    return (
      <div style={{ maxWidth: 480 }} className="stack">
        <SwitchProfile />
        <p className="muted">You can't edit this profile in this view.</p>
      </div>
    );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    save.mutate({
      preferred_name: preferred.trim() || null,
      contact_email: contact.trim() || null,
      pronouns: pronouns.trim() || null,
      profile_checked: true,
    });
  };

  return (
    <>
      {!firstVisit && (
        <div style={{ maxWidth: 480, marginBottom: '1.5rem' }}>
          <SwitchProfile />
        </div>
      )}
      <div className={firstVisit ? 'center-page' : undefined} style={firstVisit ? { marginTop: '8vh' } : { maxWidth: 480 }}>
        <h1>{firstVisit ? 'Check your details' : 'Profile'}</h1>
        {firstVisit && <p className="muted">Your group and TA will see these details. You can update them later.</p>}
        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="pn">Preferred name</label>
            <input id="pn" type="text" maxLength={80} value={preferred} onChange={(e) => setPreferred(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ce">Contact email</label>
            <input id="ce" type="email" value={contact} onChange={(e) => setContact(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pr">Pronouns (optional)</label>
            <input id="pr" type="text" maxLength={40} value={pronouns} onChange={(e) => setPronouns(e.target.value)} />
          </div>
          <p className="muted" style={{ fontSize: '0.85rem' }}>
            Signed in as <span className="mono">{profile.email}</span>
          </p>
          <div className="row">
            {/* First visit: Save also marks the profile checked, so it's always available there. */}
            <button type="submit" className="primary" disabled={save.isPending || (!firstVisit && !dirty)}>
              Save
            </button>
            {firstVisit && (
              <button type="button" onClick={() => save.mutate({ profile_checked: true })} disabled={save.isPending}>
                Skip for now
              </button>
            )}
            {save.isSuccess && !firstVisit && !dirty && <span className="ok-text">Saved</span>}
          </div>
          <ErrorMsg error={save.error} />
        </form>
      </div>
      {!firstVisit && subject && subject.role !== 'student' && (
        <div className="section">
          <TaAvailability subject={subject} />
        </div>
      )}
    </>
  );
}
