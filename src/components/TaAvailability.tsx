import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AvailabilityGrid } from './AvailabilityGrid';
import { Empty, ErrorMsg, Loading, SaveIndicator, type SaveState } from './ui';
import { buildGrid, type WindowShape } from '../lib/slots';
import { busySlots, useTaAvailability, useTaGroupsSchedule } from '../lib/queries';
import { supabase } from '../lib/supabase';
import type { Subject } from '../lib/auth';

/**
 * A TA's own availability, set once and used for all their groups. Students never see it.
 * The grid spans every review window of the TA's groups; red cells already have a meeting.
 */
export function TaAvailability({ subject }: { subject: Subject }) {
  const qc = useQueryClient();
  const sched = useTaGroupsSchedule([subject.email]);
  const ids = useMemo(() => (subject.profileId ? [subject.profileId] : []), [subject.profileId]);
  const availQ = useTaAvailability(ids);

  const shape: WindowShape | null = useMemo(() => {
    const ws = sched.data?.windows ?? [];
    if (!ws.length) return null;
    const min = (xs: string[]) => xs.reduce((a, b) => (b < a ? b : a));
    const max = (xs: string[]) => xs.reduce((a, b) => (b > a ? b : a));
    return {
      start_date: min(ws.map((w) => w.start_date)),
      end_date: max(ws.map((w) => w.end_date)),
      day_start: min(ws.map((w) => w.day_start)),
      day_end: max(ws.map((w) => w.day_end)),
      slot_minutes: Math.min(...ws.map((w) => w.slot_minutes)),
      meeting_minutes: Math.min(...ws.map((w) => w.meeting_minutes)),
    };
  }, [sched.data]);
  const grid = useMemo(() => (shape ? buildGrid(shape) : null), [shape]);
  const busy = useMemo(
    () => (grid && shape ? busySlots(grid.slots.flat(), shape.slot_minutes, sched.data?.meetings ?? []) : undefined),
    [grid, shape, sched.data],
  );

  const server = useMemo(() => availQ.data?.get(subject.profileId ?? '') ?? new Set<string>(), [availQ.data, subject.profileId]);
  const [mine, setMine] = useState<Set<string>>(server);
  const [state, setState] = useState<SaveState>('idle');
  const [err, setErr] = useState<string | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!dirty.current) setMine(server);
  }, [server]);

  const disabled = subject.readOnly || !subject.profileId;
  const save = async (set: Set<string>) => {
    setState('saving');
    const { error } = await supabase.rpc('save_ta_availability', { slots: [...set] });
    if (error) {
      setState('error');
      setErr(error.message);
      return;
    }
    dirty.current = false;
    setState('saved');
    setErr(null);
    qc.invalidateQueries({ queryKey: ['taAvailability'] });
  };
  const onPaint = (next: Set<string>, done: boolean) => {
    dirty.current = true;
    setMine(next);
    if (done) {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => save(next), 400);
    }
  };

  return (
    <div className="stack">
      <div className="spread">
        <h2 style={{ margin: 0 }}>My availability</h2>
        <div className="row">
          <span className="muted">{mine.size} slots marked</span>
          <SaveIndicator state={state} error={err} />
        </div>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        Used for all your groups. Students don't see it. Changes save automatically.
      </p>
      {sched.isLoading || availQ.isLoading ? (
        <Loading />
      ) : sched.error ? (
        <ErrorMsg error={sched.error} />
      ) : !grid ? (
        <Empty>None of your groups has a review window yet.</Empty>
      ) : (
        <>
          <AvailabilityGrid grid={grid} mode="paint" mine={mine} busy={busy} onPaint={disabled ? undefined : onPaint} disabled={disabled} />
          <div className="legend">
            <span>
              <span className="sw" style={{ background: '#3c7a4a' }} />
              Free
            </span>
            <span>
              <span className="sw" style={{ background: '#e58f8f' }} />
              You already have a meeting
            </span>
            <span>Times are Eastern (New York).</span>
          </div>
        </>
      )}
    </div>
  );
}
