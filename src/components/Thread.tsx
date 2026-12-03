import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Empty, ErrorMsg, Loading } from './ui';
import { must, supabase } from '../lib/supabase';
import { fmtDateTime } from '../lib/time';
import type { GroupPerson, Message } from '../lib/types';
import type { Subject } from '../lib/auth';

// Turn bare URLs into links; everything else stays plain text.
function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer">
            {p}
          </a>
        ) : (
          p
        ),
      )}
    </>
  );
}

export function Thread({ groupId, people, subject }: { groupId: string; people: GroupPerson[]; subject: Subject }) {
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const msgsQ = useQuery({
    queryKey: ['messages', groupId],
    refetchInterval: 60000,
    queryFn: async () =>
      must(
        await supabase.from('messages').select('*').eq('group_id', groupId).order('created_at', { ascending: true }).limit(500),
      ) as Message[],
  });
  const names = new Map(
    people.filter((p) => p.profile_id).map((p) => [p.profile_id!, `${p.display_name}${p.kind === 'ta' ? ' (TA)' : ''}`]),
  );

  // Mark read whenever new messages arrive while the thread is open.
  const latest = msgsQ.data?.at(-1)?.created_at;
  useEffect(() => {
    if (!latest || subject.readOnly || !subject.profileId) return;
    supabase
      .from('message_reads')
      .upsert({ group_id: groupId, user_id: subject.profileId, last_read_at: new Date().toISOString() })
      .then(() => qc.invalidateQueries({ queryKey: ['unread'] }));
  }, [latest, groupId, subject.profileId, subject.readOnly, qc]);

  const send = useMutation({
    mutationFn: async () =>
      must(await supabase.from('messages').insert({ group_id: groupId, author: subject.profileId, body: body.trim() })),
    onSuccess: () => {
      setBody('');
      qc.invalidateQueries({ queryKey: ['messages', groupId] });
    },
  });

  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <p className="muted" style={{ fontSize: '0.85rem' }}>
        Visible to the group, its TA and head TAs. Not for grading questions. Refreshes every minute.
      </p>
      {msgsQ.isLoading ? (
        <Loading />
      ) : msgsQ.error ? (
        <ErrorMsg error={msgsQ.error} />
      ) : (msgsQ.data ?? []).length === 0 ? (
        <Empty>No messages yet.</Empty>
      ) : (
        <div className="card" style={{ paddingTop: '0.25rem', paddingBottom: '0.25rem' }}>
          {msgsQ.data!.map((m) => (
            <div className="msg" key={m.id}>
              <div className="msg-head">
                <strong style={{ color: 'var(--text)' }}>{names.get(m.author) ?? 'Head TA'}</strong> · {fmtDateTime(m.created_at)}
                {m.edited_at && ' · edited'}
              </div>
              <div className="msg-body">
                <Linkify text={m.body} />
              </div>
            </div>
          ))}
        </div>
      )}
      {!subject.readOnly && subject.profileId && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim()) send.mutate();
          }}
        >
          <label htmlFor="msg-body">Message</label>
          <textarea id="msg-body" value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
          <div className="row" style={{ marginTop: '0.5rem' }}>
            <button type="submit" className="primary" disabled={!body.trim() || send.isPending}>
              Post
            </button>
          </div>
          <ErrorMsg error={send.error} />
        </form>
      )}
    </div>
  );
}
