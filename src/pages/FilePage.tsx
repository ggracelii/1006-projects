import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { must, supabase } from '../lib/supabase';
import { parseNotebook } from '../lib/notebook';
import { fmtDateTime } from '../lib/time';
import type { Submission } from '../lib/types';
import { NotebookView } from '../components/NotebookView';
import { colabUrl, signedUrl } from '../components/Submissions';
import { ErrorMsg, Loading } from '../components/ui';

/** Read-only notebook viewer. The file is fetched through a 10-minute signed URL; code never runs. */
export function FilePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['file', id],
    staleTime: 5 * 60000,
    queryFn: async () => {
      const sub = must(await supabase.from('submissions').select('*').eq('id', id!).single()) as Submission;
      if (!sub.storage_path) throw new Error('This submission has no file.');
      const url = await signedUrl(sub.storage_path);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Couldn't load the file (${res.status}).`);
      return { sub, nb: parseNotebook(await res.text()) };
    },
  });
  const colab = colabUrl(q.data?.sub.repo_url ?? null);
  return (
    <>
      <div className="page-head">
        <div>
          <button type="button" className="link" onClick={() => navigate(-1)}>
            Back
          </button>
          <h1 style={{ margin: '0.25rem 0 0' }}>{q.data?.sub.filename ?? 'Notebook'}</h1>
          {q.data && <div className="muted">Uploaded {fmtDateTime(q.data.sub.created_at)} · read-only, code is not run</div>}
        </div>
        <div className="row">
          {q.data?.sub.storage_path && (
            <button
              type="button"
              onClick={async () =>
                window.open(await signedUrl(q.data!.sub.storage_path!, q.data!.sub.filename ?? 'notebook.ipynb'), '_blank', 'noopener')
              }
            >
              Download
            </button>
          )}
          {colab && (
            <a className="btn" href={colab} target="_blank" rel="noopener noreferrer">
              Open in Colab
            </a>
          )}
        </div>
      </div>
      {q.isLoading ? <Loading what="Loading notebook" /> : q.error ? <ErrorMsg error={q.error} /> : <NotebookView nb={q.data!.nb} />}
    </>
  );
}
