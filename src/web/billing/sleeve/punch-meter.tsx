import { useId } from 'react';
import { PLAN_SLEEVE_COPY as COPY } from '@/shared/copy/plan-sleeve.ts';
import { cn } from '../../lib/cn.ts';
import { formatCount } from '../../lib/format.ts';
import { meterState } from './meter-state.ts';
import { punchModel } from './punch-model.ts';
import './punch.css';

export interface PunchMeterProps {
  label: string;
  value: number;
  /** null is no limit: no dots, "No limit". */
  limit: number | null;
  /** The overage cap in the value's unit; marks the last slot. */
  cap?: number;
  /** A hard limit blocks at the top (a free plan): full reads as danger, not as billed overage. */
  hard?: boolean;
  /** Prints a number; default is a plain count. */
  format?: (n: number) => string;
  /** Replaces the state words ("Near limit", "At limit", "N over"). */
  sub?: string;
  /** Money or detail after the state, such as "2 blocks · $3.00 so far". */
  extra?: string;
  size?: 'default' | 'compact' | 'stack' | 'cell';
  className?: string;
}

const R = 5.25;
const PITCH = 14;

/** One svg row of punches under a real meter. The printed figure is also the meter's value text. */
export function PunchMeter({
  label,
  value,
  limit,
  cap,
  hard,
  format = formatCount,
  sub,
  extra,
  size = 'default',
  className,
}: PunchMeterProps) {
  const labelId = useId();
  const m = punchModel(value, limit, cap === undefined ? {} : { cap });
  const state = meterState(value, limit);
  const over = limit !== null && value > limit;
  const words =
    sub ??
    (over
      ? `${format(value - (limit ?? 0))} ${COPY.over}`
      : state === 'full'
        ? COPY.atLimit
        : state === 'near'
          ? COPY.nearLimit
          : undefined);
  const figure = m.unlimited
    ? `${format(value)} · ${COPY.noLimit}`
    : `${format(value)} ${COPY.of} ${format(limit ?? 0)}`;
  const detail = [words, extra].filter(Boolean).join(' · ');
  const tone = state === 'full' && hard ? 'danger' : state === 'ok' ? 'ok' : 'warn';
  const dots = Array.from({ length: m.slots }, (_, i) => {
    const kind = i < m.on ? 'on' : i >= m.slots - m.over ? 'over' : 'off';
    return { i, kind, cap: m.capSlot && i === m.slots - 1 };
  });
  return (
    <div className={cn('sl-m', className)} data-size={size} data-tone={tone}>
      <span className="sl-ml" id={labelId}>
        {label}
      </span>
      {m.unlimited ? null : (
        // biome-ignore lint/a11y/useSemanticElements: <meter> cannot hold the svg row
        <span
          className="sl-mp"
          role="meter"
          aria-labelledby={labelId}
          aria-valuenow={value}
          aria-valuemin={0}
          aria-valuemax={limit ?? value}
          aria-valuetext={detail ? `${figure}, ${detail}` : figure}
        >
          <svg
            className="sl-pn"
            viewBox={`0 0 ${m.slots * PITCH} ${PITCH}`}
            aria-hidden="true"
            focusable="false"
          >
            {dots.map((d) => (
              <g key={d.i} className={cn('sl-dot', d.kind, d.cap && 'cap')}>
                <circle cx={d.i * PITCH + PITCH / 2} cy={PITCH / 2} r={R} />
                {d.kind === 'over' ? (
                  <path d={`M${d.i * PITCH + 5.5} 4.5l5 5m0-5l-5 5`} className="x" />
                ) : null}
              </g>
            ))}
          </svg>
        </span>
      )}
      <span className="sl-mv">
        <span className="sl-fig">
          <b>{format(value)}</b>
          {m.unlimited ? ` · ${COPY.noLimit}` : ` ${COPY.of} ${format(limit ?? 0)}`}
        </span>
        {detail ? (
          <small className="sl-sub" title={detail}>
            {detail}
          </small>
        ) : null}
      </span>
    </div>
  );
}
