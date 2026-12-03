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

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!canUpload) return;
    upload([...e.dataTransfer.files]);
  };

  const canDelete = (s: Submission) =>
    !subject.readOnly &&
    (subject.role === 'admin' || (s.uploaded_by === subject.profileId && Date.now() - new Date(s.created_at).getTime() < 3600000));

  return (
    <div className="stack">
      <p className="muted" style={{ margin: 0 }}>
        Files here are only a reference for your TA during the code review. This is <strong>not</strong> the official project
        submission.
      </p>
      {due && (
        <p style={{ margin: 0 }}>
          Please upload by <strong>{fmtDateTime(due)}</strong> so your TA can look before the review.
        </p>
      )}
      {canUpload && (
        // In admin "View as" the controls show exactly as the user sees them, but disabled.
        <fieldset className="card stack" disabled={subject.readOnly} style={{ margin: 0, minWidth: 0 }}>
          {subject.readOnly && (
            <p className="muted" style={{ margin: 0 }}>
              Uploading is turned off while viewing as someone else.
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
            <p style={{ margin: '0 0 0.5rem' }}>Drag files here, or</p>
            <button type="button" onClick={() => fileInput.current?.click()} disabled={!!progress}>
              Upload files
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={ALLOWED.map((x) => `.${x}`).join(',')}
              className="sr-only"
              onChange={(e) => {
                upload([...(e.target.files ?? [])]);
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
              onClick={() => addLink.mutate()}
              disabled={!/^https:\/\/github\.com\//.test(repoUrl.trim()) || addLink.isPending}
            >
              Add link without a file
            </button>
            <span className="faint" style={{ fontSize: '0.8rem' }}>
              The link and note are also saved with any files you upload now.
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
        <Empty>Nothing uploaded yet.</Empty>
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
