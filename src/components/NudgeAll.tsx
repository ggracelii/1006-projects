import { useQuery } from '@tanstack/react-query';
import { must, supabase } from '../lib/supabase';
import { nudgeEmail } from '../lib/email';
import type { OverviewRow } from '../lib/types';
import { EmailButton } from './EmailButton';
import { ErrorMsg } from './ui';

/** Emails of students who have entered any availability (read-only; one row each). */
function useFilledEmails() {
  return useQuery({
    queryKey: ['filledEmails'],
    queryFn: async () => {
      const out = new Set<string>();
      for (let from = 0; ; from += 1000) {
        const rows = must(
          await supabase
            .from('profiles')
            .select('email, availability!inner(user_id)')
            .eq('role', 'student')
            .limit(1, { referencedTable: 'availability' })
            .order('email')
            .range(from, from + 999),
        ) as { email: string }[];
        for (const r of rows) out.add(r.email);
        if (rows.length < 1000) return out;
      }
    },
  });
}

/**
 * On a TA's My groups page: nudge every student in their groups who hasn't entered availability
 * (groups that already have a meeting are skipped). The test group counts, so it can be tried out.
 */
export function NudgeAll({ rows }: { rows: OverviewRow[] }) {
  const filledQ = useFilledEmails();
  const targets = rows.filter((r) => !r.meeting_starts && r.filled_count < r.member_count);
  const recipients = filledQ.data
    ? targets.flatMap((r) => r.members.filter((m) => !filledQ.data.has(m.email)).map((m) => ({ name: m.name, email: m.email })))
    : [];
  // Deadline in the email: the one most groups have (they can differ after a reopen).
  const counts = new Map<string, number>();
  for (const r of targets) if (r.window_closes_at) counts.set(r.window_closes_at, (counts.get(r.window_closes_at) ?? 0) + 1);
  const closesAt = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (filledQ.error) return <ErrorMsg error={filledQ.error} />;
  if (!filledQ.data || !closesAt) return null;
  const groups = new Set(targets.filter((r) => r.members.some((m) => !filledQ.data.has(m.email))).map((r) => r.group_id)).size;
  return (
    <div className="row" style={{ marginBottom: '0.75rem', alignItems: 'center' }}>
      <EmailButton
        label={`Nudge my students (${recipients.length})`}
        email={nudgeEmail(closesAt)}
        recipients={recipients}
      />
      <span className="muted" style={{ fontSize: '0.85rem' }}>
        {recipients.length
          ? `${recipients.length} student${recipients.length === 1 ? '' : 's'} in ${groups} group${groups === 1 ? '' : 's'} haven't entered availability (groups with a meeting already set are left out).`
          : 'Every student in your groups without a meeting has entered availability.'}
      </span>
    </div>
  );
}
