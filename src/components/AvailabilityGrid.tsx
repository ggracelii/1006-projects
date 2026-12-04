import { useRef, type PointerEvent } from 'react';
import type { Grid } from '../lib/slots';
import { fmtDateTime, parseDate } from '../lib/time';

interface Heat {
  students: Map<string, string[]>;
  tas: Map<string, string[]>;
  studentTotal: number;
}

const dayLabel = (d: string) => {
  const { year, month, day } = parseDate(d);
  const dt = new Date(Date.UTC(year, month - 1, day, 12));
  return {
    wd: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    md: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  };
};

const rowLabel = (m: number) => {
  if (m % 60 !== 0) return '';
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
};

function heatColor(frac: number) {
  if (frac <= 0) return undefined;
  // light → dark green; text switches to white past the midpoint
  const l = 92 - Math.round(frac * 55);
  return `hsl(135, 35%, ${l}%)`;
}

/**
 * The when2meet-style grid. Columns are days, rows are slots.
 * - paint mode: click-and-drag (mouse or touch) to mark free/not free.
 * - heat mode: shading + counts of who is free; click a cell to select it.
 */
export function AvailabilityGrid({
  grid,
  mode,
  mine,
  onPaint,
  heat,
  selected,
  onSelect,
  everyone,
  busy,
  meeting,
  disabled,
}: {
  grid: Grid;
  mode: 'paint' | 'heat';
  mine?: Set<string>;
  onPaint?: (next: Set<string>, done: boolean) => void;
  heat?: Heat;
  selected?: string | null;
  onSelect?: (slot: string) => void;
  everyone?: Set<string>;
  /** Slots where the TA already has another group's meeting (shown red). */
  busy?: Map<string, string>;
  /** Slots covered by the group's chosen meeting (shown blue). */
  meeting?: Set<string>;
  disabled?: boolean;
}) {
  const painting = useRef<{ value: boolean; set: Set<string> } | null>(null);
  const editable = mode === 'paint' && !disabled && !!onPaint;

  const slotAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    return el?.dataset?.slot ?? null;
  };

  const apply = (slot: string) => {
    const p = painting.current;
    if (!p) return;
    if (p.value ? !p.set.has(slot) : p.set.has(slot)) {
      if (p.value) p.set.add(slot);
      else p.set.delete(slot);
      onPaint?.(new Set(p.set), false);
    }
  };

  const onDown = (e: PointerEvent) => {
    const slot = (e.target as HTMLElement).dataset.slot;
    if (!slot) return;
    if (mode === 'heat') {
      onSelect?.(slot);
      return;
    }
    if (!editable || !mine) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    painting.current = { value: !mine.has(slot), set: new Set(mine) };
    apply(slot);
  };
  const onMove = (e: PointerEvent) => {
    if (!painting.current) return;
    const slot = slotAt(e.clientX, e.clientY);
    if (slot) apply(slot);
  };
  const onUp = () => {
    if (!painting.current) return;
    const set = painting.current.set;
    painting.current = null;
    onPaint?.(new Set(set), true);
  };

  const cols = grid.days.length;
  return (
    <div className="avail-wrap">
      <div
        className={`avail${editable ? ' editable' : ''}`}
        style={{ gridTemplateColumns: `3.25rem repeat(${cols}, auto)` }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        role="grid"
        aria-label={mode === 'paint' ? 'Your availability. Drag to mark times you are free.' : 'Group availability'}
      >
        <div />
        {grid.days.map((d) => {
          const l = dayLabel(d);
          return (
            <div key={d} className="col-head" role="columnheader">
              <div>{l.wd}</div>
              <div style={{ color: 'var(--text)' }}>{l.md}</div>
            </div>
          );
        })}
        {grid.rowMinutes.map((m, r) => (
          <Row
            key={m}
            r={r}
            label={rowLabel(m)}
            grid={grid}
            mode={mode}
            mine={mine}
            heat={heat}
            selected={selected}
            everyone={everyone}
            busy={busy}
            meeting={meeting}
            editable={editable}
          />
        ))}
      </div>
    </div>
  );
}

function Row({
  r,
  label,
  grid,
  mode,
  mine,
  heat,
  selected,
  everyone,
  busy,
  meeting,
  editable,
}: {
  r: number;
  label: string;
  grid: Grid;
  mode: 'paint' | 'heat';
  mine?: Set<string>;
  heat?: Heat;
  selected?: string | null;
  everyone?: Set<string>;
  busy?: Map<string, string>;
  meeting?: Set<string>;
  editable: boolean;
}) {
  const last = r === grid.rowsPerDay - 1;
  return (
    <>
      <div className="row-head">{label}</div>
      {grid.slots.map((day, c) => {
        const slot = day[r];
        const cls = ['cell'];
        if (label) cls.push('hour');
        if (c === grid.days.length - 1) cls.push('last-col');
        if (last) cls.push('last-row');
        let style: React.CSSProperties | undefined;
        let text = '';
        let title = fmtDateTime(slot);
        if (mode === 'paint') {
          if (mine?.has(slot)) cls.push('on');
          title += mine?.has(slot) ? ' — free' : ' — not free';
        } else if (heat) {
          const s = heat.students.get(slot) ?? [];
          const t = heat.tas.get(slot) ?? [];
          const frac = heat.studentTotal ? s.length / heat.studentTotal : 0;
          style = { background: heatColor(frac), color: frac > 0.55 ? '#fff' : undefined };
          text = s.length || t.length ? `${s.length}${t.length ? '+T' : ''}` : '';
          title += ` — ${s.length}/${heat.studentTotal} students free${s.length ? ` (${s.join(', ')})` : ''}${t.length ? `; TA free` : '; TA not free'}`;
          if (everyone?.has(slot)) cls.push('everyone');
          if (meeting?.has(slot)) {
            cls.push('meeting');
            title += ' — meeting time';
          }
          if (selected === slot) cls.push('selected');
        }
        const clash = busy?.get(slot);
        if (clash) {
          cls.push('busy');
          title += ` — you have ${clash}`;
        }
        return (
          <div
            key={slot}
            data-slot={slot}
            className={cls.join(' ')}
            style={style}
            title={title}
            role="gridcell"
            aria-selected={mode === 'paint' ? !!mine?.has(slot) : selected === slot}
            aria-label={title}
            tabIndex={editable || mode === 'heat' ? -1 : undefined}
          >
            {text}
          </div>
        );
      })}
    </>
  );
}
