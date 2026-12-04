import { AlertCircle, Check, Loader2, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import { cn } from '../../lib/cn.ts';
import { formatTime } from '../../lib/format.ts';
import { Button } from '../button.tsx';

export type CheckState = 'idle' | 'waiting' | 'ok' | 'failed';

export interface InstructionCheck {
  state: CheckState;
  /** "Waiting for the device", "Device paired". */
  label: string;
  /** When it passed, in ms: shown as a clock time in the org's zone. */
  at?: number | undefined;
  /** Failed: what to do, one sentence. */
  detail?: string | undefined;
  onRetry?: (() => void) | undefined;
  /**
   * A webhook's ListenCheck or SendCheck, drawn in place of the row. The host lifts its state
   * through ListenCheck's `onChange` and sets `state` from it, so the step still ticks.
   */
  live?: ReactNode;
}

/** A step's visible check: waiting, passed with its time, or failed with what to do and Retry. */
export function CheckRow({
  state,
  label,
  at,
  detail,
  onRetry,
  live,
  zone = DEFAULT_TIME_ZONE,
}: InstructionCheck & { zone?: string | undefined }) {
  if (live) return <div className="min-w-0">{live}</div>;
  return (
    <div
      data-state={state}
      className={cn(
        'flex min-h-10 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border py-1.5 pr-1.5 pl-3 text-sm',
        state === 'ok'
          ? 'border-success-border bg-success-subtle text-success'
          : state === 'failed'
            ? 'border-danger-border bg-danger-subtle text-danger'
            : 'border-border bg-surface-raised text-fg-muted',
      )}
    >
      <span aria-hidden className="inline-flex size-5 shrink-0 items-center justify-center">
        {state === 'ok' ? (
          <Check className="wl-check size-4" />
        ) : state === 'failed' ? (
          <AlertCircle className="size-4" />
        ) : state === 'waiting' ? (
          <Loader2 className="wl-spin wl-essential size-4 text-accent-fg" />
        ) : null}
      </span>
      <span role="status" className="min-w-0 flex-1">
        <span
          className={cn(state === 'ok' || state === 'failed' ? 'font-medium text-fg-strong' : '')}
        >
          {label}
        </span>
        {state === 'ok' && at !== undefined ? (
          <span className="text-xs text-fg-muted tabular-nums">
            {' · '}
            <time dateTime={new Date(at).toISOString()}>{formatTime(at, zone)}</time>
          </span>
        ) : null}
        {state === 'failed' && detail ? <span className="text-fg"> {detail}</span> : null}
      </span>
      {state === 'failed' && onRetry ? (
        <Button variant="outline" size="sm" iconStart={<RotateCw aria-hidden />} onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}
