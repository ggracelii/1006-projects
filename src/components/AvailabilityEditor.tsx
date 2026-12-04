import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AvailabilityGrid } from './AvailabilityGrid';
import { SaveIndicator, type SaveState } from './ui';
import { buildGrid, isoKey } from '../lib/slots';
import { supabase } from '../lib/supabase';
import { fmtDateTime } from '../lib/time';
import type { AvailabilityWindow } from '../lib/types';
import type { Subject } from '../lib/auth';

/** The subject's own availability for one window, with autosave. */
export function AvailabilityEditor({
  window: w,
  rows,
  subject,
  canEditWhenClosed,
}: {
  window: AvailabilityWindow;
  rows: { user_id: string; slot_start: string }[];
  subject: Subject;
  canEditWhenClosed: boolean;
}) {
  const qc = useQueryClient();
  const grid = useMemo(() => buildGrid(w), [w]);
  const serverMine = useMemo(
    () => new Set(rows.filter((r) => r.user_id === subject.profileId).map((r) => isoKey(r.slot_start))),
    [rows, subject.profileId],
  );
  const [mine, setMine] = useState<Set<string>>(serverMine);
  const [state, setState] = useState<SaveState>('idle');
  const [err, setErr] = useState<string | null>(null);
  const dirty = useRef(false);
  const revision = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!dirty.current) setMine(serverMine);
  }, [serverMine]);

  const open = new Date(w.closes_at) > new Date() || w.reopened;
  const disabled = subject.readOnly || !subject.profileId || (!open && !canEditWhenClosed);

  // Save complete strokes in order so an older request cannot overwrite a newer one.
  const onPaint = (next: Set<string>, done: boolean) => {
    dirty.current = true;
    setMine(next);
    const current = ++revision.current;
    if (!done) return;
    setState('saving');
    saveQueue.current = saveQueue.current.then(async () => {
      const { error } = await supabase.rpc('save_availability', { wid: w.id, slots: [...next] });
      if (error) {
        if (revision.current === current) {
          setState('error');
          setErr(/row-level security/.test(error.message) ? 'availability is closed' : error.message);
        }
        return;
      }
      qc.invalidateQueries({ queryKey: ['availability', w.id] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      if (revision.current === current) {
        dirty.current = false;
        setState('saved');
        setErr(null);
      }
    }).catch((error: unknown) => {
      if (revision.current === current) {
        setState('error');
        setErr(error instanceof Error ? error.message : String(error));
      }
    });
  };

  return (
    <div className="stack">
      <div className="spread">
        <div>
          {open ? (
            <span>
              Please fill out by <strong>{fmtDateTime(w.closes_at)}</strong>
              {w.reopened && new Date(w.closes_at) <= new Date() && (
                <span className="tag accent" style={{ marginLeft: 8 }}>
                  Reopened
                </span>
              )}
            </span>
          ) : (
            <span>
              Availability closed {fmtDateTime(w.closes_at)}.{canEditWhenClosed && ' Staff can still edit their own times.'}
            </span>
          )}
        </div>
        <div className="row">
          <span className="muted">{mine.size} slots marked</span>
          <SaveIndicator state={state} error={err} />
        </div>
      </div>
      {!disabled && (
        <p className="muted" style={{ margin: 0 }}>
          Click and drag to mark the times you're free. Drag again over green cells to clear them. Changes save automatically.
        </p>
      )}
      <AvailabilityGrid grid={grid} mode="paint" mine={mine} onPaint={disabled ? undefined : onPaint} disabled={disabled} />
      <div className="legend">
        <span>
          <span className="sw" style={{ background: '#3c7a4a' }} />
          Free
        </span>
        <span>
          <span className="sw" />
          Not free
        </span>
        <span>Times are Eastern (New York).</span>
      </div>
      {!disabled && mine.size > 0 && (
        <div>
          <button type="button" className="link" onClick={() => onPaint(new Set(), true)}>
            Clear all my times
          </button>
        </div>
      )}
    </div>
  );
}
