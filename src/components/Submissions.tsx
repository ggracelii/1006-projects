import { useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConfirmButton, Empty, ErrorMsg, Loading } from './ui';
import { useSettings, useSubmissions } from '../lib/queries';
import { must, supabase } from '../lib/supabase';
import { fmtDateTime } from '../lib/time';
import type { GroupPerson, Submission } from '../lib/types';
import type { Subject } from '../lib/auth';

export const ALLOWED = ['ipynb', 'py', 'zip', 'pdf', 'md', 'csv'];
export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 20;

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';
const safeName = (name: string) =>
  name
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(-120);
const sizeLabel = (b: number | null) =>
  b == null ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`;

export async function signedUrl(path: string, download?: string) {
  const { data, error } = await supabase.storage.from('submissions').createSignedUrl(path, 600, download ? { download } : undefined);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

/** Colab can open notebooks straight from GitHub: github.com/<o>/<r>/blob/<ref>/<path>.ipynb */
export function colabUrl(repoUrl: string | null): string | null {
  if (!repoUrl) return null;
  const m = repoUrl.match(/^https:\/\/github\.com\/([^/]+\/[^/]+\/blob\/.+\.ipynb)$/);
  return m ? `https://colab.research.google.com/github/${m[1]}` : null;
}

export function SubmissionsPanel({
  groupId,
  people,
  subject,
  canUpload,
}: {
  groupId: string;
  people: GroupPerson[];
  subject: Subject;
  canUpload: boolean;
}) {
  const qc = useQueryClient();
  const subsQ = useSubmissions(groupId);
  const settingsQ = useSettings();
  const due = settingsQ.data?.submission_due_at ?? null;
  const [over, setOver] = useState(false);
  const [repoUrl, setRepoUrl] = useState('');
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Students confirm, every time, that this isn't the official (Gradescope) submission.
  const ackDialog = useRef<HTMLDialogElement>(null);
  type Pending = { kind: 'files'; files: File[] } | { kind: 'pick' } | { kind: 'link' };
  const [pending, setPending] = useState<Pending | null>(null);
  const [ack, setAck] = useState(false);
  const mustAck = subject.role === 'student';
  const subs = subsQ.data ?? [];
  const byProfile = new Map(people.filter((p) => p.profile_id).map((p) => [p.profile_id!, p.display_name]));

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['submissions', groupId] });
    qc.invalidateQueries({ queryKey: ['overview'] });
  };

  const upload = async (files: File[]) => {
    setErr(null);
    const problems: string[] = [];
    const ok = files.filter((f) => {
      if (!ALLOWED.includes(ext(f.name))) problems.push(`${f.name}: only .${ALLOWED.join(', .')} files`);
      else if (f.size > MAX_BYTES) problems.push(`${f.name}: larger than 10 MB`);
      else return true;
      return false;
    });
    if (subs.length + ok.length > MAX_FILES) {
      problems.push(`A group can have at most ${MAX_FILES} files. Delete some first.`);
      ok.length = Math.max(0, MAX_FILES - subs.length);
    }
    for (const [i, f] of ok.entries()) {
      setProgress(`Uploading ${f.name} (${i + 1} of ${ok.length})…`);
      const path = `${groupId}/${crypto.randomUUID()}-${safeName(f.name)}`;
      const up = await supabase.storage
        .from('submissions')
        .upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false });
      if (up.error) {
        problems.push(`${f.name}: ${up.error.message}`);
        continue;
      }
      const ins = await supabase.from('submissions').insert({
        group_id: groupId,
        storage_path: path,
        filename: f.name,
        size_bytes: f.size,
        repo_url: repoUrl.trim() || null,
        note: note.trim() || null,
      });
      if (ins.error) {
        problems.push(`${f.name}: ${ins.error.message}`);
        await supabase.storage.from('submissions').remove([path]);
      }
    }
    setProgress(null);
    if (problems.length) setErr(problems.join('\n'));
    else {
      setNote('');
    }
    refresh();
  };

  const addLink = useMutation({
    mutationFn: async () =>
      must(await supabase.from('submissions').insert({ group_id: groupId, repo_url: repoUrl.trim(), note: note.trim() || null })),
    onSuccess: () => {
      setRepoUrl('');
      setNote('');
      refresh();
    },
  });

  const remove = async (s: Submission) => {
    if (s.storage_path) {
      const r = await supabase.storage.from('submissions').remove([s.storage_path]);
      if (r.error) throw new Error(r.error.message);
    }
    const d = await supabase.from('submissions').delete().eq('id', s.id).select();
    if (d.error) throw new Error(d.error.message);
    if (!d.data?.length) throw new Error('You can only delete your own uploads within an hour of uploading.');
    refresh();
  };

  const run = (p: Pending) => {
    if (p.kind === 'files') upload(p.files);
    else if (p.kind === 'pick') fileInput.current?.click();
    else addLink.mutate();
  };
  const ask = (p: Pending) => {
    if (p.kind === 'files' && p.files.length === 0) return;
    if (!mustAck) return run(p);
    setPending(p);
    setAck(false);
    ackDialog.current?.showModal();
  };
  const confirmAck = () => {
    const p = pending;
    ackDialog.current?.close();
    if (p) run(p); // a click, so the browser still lets us open the file chooser
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!canUpload) return;
    ask({ kind: 'files', files: [...e.dataTransfer.files] });
  };

  const canDelete = (s: Submission) =>
    !subject.readOnly &&
    (subject.role === 'admin' || (s.uploaded_by === subject.profileId && Date.now() - new Date(s.created_at).getTime() < 3600000));

  return (
    <div className="stack">
      <p className="muted" style={{ margin: 0 }}>
        These files are for your TA to review. <strong>They do not count as your official project submission.</strong>
      </p>
      <p className="muted" style={{ margin: 0 }}>
        Files and links here are shared with your whole group: everyone in the group and your TA can see and open them.
      </p>
      <dialog ref={ackDialog} onClose={() => setPending(null)}>
        <h2>{pending?.kind === 'files' ? 'Double-check before uploading' : 'This is not your official submission'}</h2>
        <div className="stack">
          <p
            style={{
              margin: 0,
              padding: '0.6rem 0.85rem',
              border: '1px solid var(--amber-border)',
              borderRadius: 'var(--radius)',
              background: 'var(--amber-soft)',
              color: 'var(--amber)',
            }}
          >
            {pending?.kind === 'files'
              ? `You're about to upload ${pending.files.length === 1 ? 'this file' : `these ${pending.files.length} files`} for your TA to look at during the code review.`
              : pending?.kind === 'pick'
                ? "You're about to upload files for your TA to look at during the code review."
                : "You're adding a link for your TA to look at during the code review."}{' '}
            It does not count as your project submission.
          </p>
          {pending?.kind === 'files' && (
            <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.9rem' }}>
              {pending.files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="mono">
                  {f.name} <span className="faint">({sizeLabel(f.size)})</span>
                </li>
              ))}
            </ul>
          )}
          <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', fontWeight: 400 }}>
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} style={{ marginTop: '0.2rem', width: 'auto' }} />
            <span>
              I acknowledge that this is <strong>NOT</strong> an official submission, and that I must submit my project on{' '}
              <strong>Gradescope</strong> by the official project deadline.
            </span>
          </label>
        </div>
        <div className="row" style={{ marginTop: '1.25rem', justifyContent: 'flex-end' }}>
          <button type="button" onClick={() => ackDialog.current?.close()}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!ack} onClick={confirmAck}>
            {pending?.kind === 'link' ? 'Add link' : pending?.kind === 'pick' ? 'Choose files' : 'Upload'}
          </button>
        </div>
      </dialog>
      {due && (
        <p style={{ margin: 0 }}>
          Upload by <strong>{fmtDateTime(due)}</strong> so your TA has time to review the files.
        </p>
      )}
      {canUpload && (
        // In admin "View as" the controls show exactly as the user sees them, but disabled.
        <fieldset className="card stack" disabled={subject.readOnly} style={{ margin: 0, minWidth: 0 }}>
          {subject.readOnly && (
            <p className="muted" style={{ margin: 0 }}>
              File uploads are unavailable in this view.
            </p>
          )}
          <div
            className={`dropzone${over ? ' over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              if (subject.readOnly) {
                e.preventDefault();
                setOver(false);
                return;
              }
              onDrop(e);
            }}
          >
            <p style={{ margin: '0 0 0.5rem' }}>Drag files here or</p>
            <button type="button" onClick={() => ask({ kind: 'pick' })} disabled={!!progress}>
              Upload files
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={ALLOWED.map((x) => `.${x}`).join(',')}
              className="sr-only"
              onChange={(e) => {
                // Students confirm again once they see which files they picked.
                ask({ kind: 'files', files: [...(e.target.files ?? [])] });
                e.target.value = '';
              }}
            />
            <p className="faint" style={{ margin: '0.5rem 0 0', fontSize: '0.8rem' }}>
              .ipynb, .py, .zip, .pdf, .md, .csv · up to 10 MB each · {subs.length}/{MAX_FILES} files used
            </p>
          </div>
          <div className="inline-fields">
            <div className="field">
              <label htmlFor="repo">GitHub link (optional)</label>
              <input id="repo" type="url" placeholder="https://github.com/…" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="note">Note (optional)</label>
              <input id="note" type="text" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <div className="row">
            <button
              type="button"
              onClick={() => ask({ kind: 'link' })}
              disabled={!/^https:\/\/github\.com\//.test(repoUrl.trim()) || addLink.isPending}
            >
              Add link without a file
            </button>
            <span className="faint" style={{ fontSize: '0.8rem' }}>
              New uploads will include this link and note.
            </span>
          </div>
          {progress && (
            <p className="muted" role="status">
              {progress}
            </p>
          )}
          {err && (
            <div className="error-box" role="alert" style={{ whiteSpace: 'pre-line' }}>
              {err}
            </div>
          )}
          <ErrorMsg error={addLink.error} />
        </fieldset>
      )}

      {subsQ.isLoading ? (
        <Loading />
      ) : subsQ.error ? (
        <ErrorMsg error={subsQ.error} />
      ) : subs.length === 0 ? (
        <Empty>No files or links yet.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>File</th>
                <th>Uploaded by</th>
                <th>When</th>
                <th className="num">Size</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {subs.map((s) => {
                const colab = colabUrl(s.repo_url);
                return (
                  <tr key={s.id}>
                    <td>
                      {s.filename ? (
                        ext(s.filename) === 'ipynb' ? (
                          <Link to={`/file/${s.id}`}>{s.filename}</Link>
                        ) : (
                          <button
                            type="button"
                            className="link"
                            onClick={async () => window.open(await signedUrl(s.storage_path!, s.filename!), '_blank', 'noopener')}
                          >
                            {s.filename}
                          </button>
                        )
                      ) : (
                        <span className="muted">Link only</span>
                      )}
                      {s.repo_url && (
                        <div style={{ fontSize: '0.8rem' }}>
                          <a href={s.repo_url} target="_blank" rel="noopener noreferrer">
                            {s.repo_url.replace('https://github.com/', 'github.com/')}
                          </a>
                          {colab && (
                            <>
                              {' · '}
                              <a href={colab} target="_blank" rel="noopener noreferrer">
                                Open in Colab
                              </a>
                            </>
                          )}
                        </div>
                      )}
                      {s.note && (
                        <div className="muted" style={{ fontSize: '0.8rem' }}>
                          {s.note}
                        </div>
                      )}
                    </td>
                    <td>{(s.uploaded_by && byProfile.get(s.uploaded_by)) || 'Staff'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {fmtDateTime(s.created_at)}
                    </td>
                    <td className="num">{sizeLabel(s.size_bytes)}</td>
                    <td style={{ textAlign: 'right' }}>
                      {canDelete(s) && (
                        <ConfirmButton
                          label="Delete"
                          danger
                          title="Delete this upload?"
                          body={
                            <p>
                              This permanently deletes <strong>{s.filename ?? s.repo_url}</strong> for everyone in the group.
                            </p>
                          }
                          confirmLabel="Delete"
                          onConfirm={() => remove(s)}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
