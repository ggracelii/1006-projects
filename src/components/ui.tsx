import { useId, useRef, useState, type ReactNode } from 'react';

export function Loading({ what = 'Loading' }: { what?: string }) {
  return (
    <p className="muted" role="status">
      {what}…
    </p>
  );
}

export function ErrorMsg({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div className="error-box" role="alert">
      {msg}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="muted">{children}</p>;
}

/**
 * A button that asks for confirmation in a dialog naming exactly what will change.
 * Optional `typeToConfirm` requires typing a phrase first.
 */
export function ConfirmButton({
  label,
  title,
  body,
  confirmLabel,
  onConfirm,
  danger,
  disabled,
  typeToConfirm,
  className,
  confirmDisabled,
}: {
  label: string;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<unknown> | unknown;
  danger?: boolean;
  disabled?: boolean;
  typeToConfirm?: string;
  className?: string;
  /** Keeps the dialog's confirm button off until something inside the dialog is done. */
  confirmDisabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const confirmId = useId();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [typed, setTyped] = useState('');
  return (
    <>
      <button
        type="button"
        className={className ?? (danger ? 'danger' : undefined)}
        disabled={disabled}
        onClick={() => ref.current?.showModal()}
      >
        {label}
      </button>
      <dialog
        ref={ref}
        onClose={() => {
          setErr(null);
          setTyped('');
        }}
      >
        <h2>{title}</h2>
        <div className="stack">{body}</div>
        {typeToConfirm && (
          <div className="field" style={{ marginTop: '1rem' }}>
            <label htmlFor={confirmId}>
              Type <code>{typeToConfirm}</code> to confirm
            </label>
            <input id={confirmId} type="text" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </div>
        )}
        <ErrorMsg error={err} />
        <div className="row" style={{ marginTop: '1.25rem', justifyContent: 'flex-end' }}>
          <button type="button" onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button
            type="button"
            className={danger ? 'danger' : 'primary'}
            disabled={busy || confirmDisabled || (!!typeToConfirm && typed !== typeToConfirm)}
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await onConfirm();
                ref.current?.close();
              } catch (e) {
                setErr(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </dialog>
    </>
  );
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';
export function SaveIndicator({ state, error }: { state: SaveState; error?: string | null }) {
  if (state === 'saving')
    return (
      <span className="muted" role="status">
        Saving…
      </span>
    );
  if (state === 'saved')
    return (
      <span className="ok-text" role="status">
        Saved
      </span>
    );
  if (state === 'error')
    return (
      <span className="error-text" role="alert">
        Not saved{error ? `: ${error}` : ''}
      </span>
    );
  return null;
}

export function StatusTag({ status }: { status: 'not_started' | 'draft' | 'submitted' }) {
  if (status === 'submitted') return <span className="tag ok">Submitted</span>;
  if (status === 'draft') return <span className="tag warn">Draft</span>;
  return <span className="tag">Not started</span>;
}
