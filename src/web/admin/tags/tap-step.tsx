import { TAG_COPY, TAG_ERROR_COPY } from '@/shared/copy/tags.ts';
import { Callout, useNow } from '@/web/ui/index.ts';
import { type InstructionStep, Instructions } from '@/web/ui/instructions/instructions.tsx';
import { formatCountdown } from '../scanning/scanners/labels.ts';
import { TAP_WORDS } from './assign-words.ts';
import type { Enrollment } from './enroll-api.ts';
import { EnrollArt } from './enroll-art.tsx';
import { endedOutcome } from './enroll-face.tsx';
import { fill } from './words.ts';

const D = TAG_COPY.dialog;
/** After this long without the scanner showing the request, say it may be busy. */
const SLOW_MS = 5000;

/** A ring that drains over the request's life: state, so it moves under reduced motion too. */
function Ring({ left, total }: { left: number; total: number }) {
  const r = 9;
  const c = 2 * Math.PI * r;
  const part = Math.min(1, Math.max(0, left / Math.max(1, total)));
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="wl-enroll-ring wl-essential size-5 -rotate-90">
      <circle cx="12" cy="12" r={r} fill="none" stroke="var(--color-border)" strokeWidth="2.5" />
      <circle
        cx="12"
        cy="12"
        r={r}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - part)}
      />
    </svg>
  );
}

/** The art, what the tag works with, the tag's own error and the time left. */
function TapNode({
  enrollment,
  summary,
  now,
}: {
  enrollment: Enrollment;
  summary: string;
  now: number;
}) {
  const left = enrollment.expiresAt - now;
  const tagError = enrollment.errorCode ? TAG_ERROR_COPY[enrollment.errorCode] : null;
  return (
    <div className="wl-enroll-face flex flex-col items-center gap-3 text-center">
      <EnrollArt stage="waiting" />
      <p className="text-sm text-fg-muted">{summary}</p>
      {tagError ? (
        <Callout tone="warning" className="w-full text-left">
          {tagError}
        </Callout>
      ) : null}
      <p className="flex items-center justify-center gap-2 text-sm text-fg-muted">
        <Ring left={left} total={enrollment.expiresAt - enrollment.createdAt} />
        <span aria-live="off">{fill(D.expires, { time: formatCountdown(Math.max(0, left)) })}</span>
      </p>
      <p role="status" className="sr-only">
        {left <= 0 ? 'Expired' : left <= 30_000 ? '30 seconds left' : ''}
      </p>
    </div>
  );
}

/**
 * The scanner request as instructions: it opens on the scanner by itself, then waits for the tap.
 * An ended request ends both checks; "Retry" sends again where sending again helps.
 */
export function TapStep({
  enrollment,
  scannerName,
  summary,
  voided,
  sending,
  onRetry,
  zone,
}: {
  enrollment: Enrollment | undefined;
  scannerName: string;
  summary: string;
  voided: boolean;
  /** A new request is being created: the old one no longer counts. */
  sending: boolean;
  onRetry: () => void;
  zone?: string | undefined;
}) {
  const now = useNow(1000);
  const v = { scanner: scannerName };
  const current = sending ? undefined : enrollment;
  const ended = current ? endedOutcome(current, scannerName) : null;
  const over = !sending && (voided || ended !== null);
  const shown = current?.shownAt != null;
  const slow = current && !shown && now - current.createdAt > SLOW_MS;
  const where = fill(TAP_WORDS.where, v);

  const open: InstructionStep['check'] = shown
    ? { state: 'ok', label: fill(TAP_WORDS.shown, v), at: current?.shownAt ?? undefined }
    : over
      ? { state: 'idle', label: fill(TAP_WORDS.notOpened, v) }
      : { state: 'waiting', label: slow ? fill(D.slow, v) : fill(TAP_WORDS.sent, v) };

  const tap: InstructionStep['check'] = sending
    ? { state: 'idle', label: TAP_WORDS.later }
    : voided
      ? { state: 'failed', label: D.voided }
      : ended
        ? {
            state: 'failed',
            label: ended.title,
            detail: ended.sub,
            onRetry: ended.kind === 'again' ? onRetry : undefined,
          }
        : shown
          ? { state: 'waiting', label: TAP_WORDS.waiting }
          : { state: 'idle', label: TAP_WORDS.later };

  const steps: InstructionStep[] = [
    {
      id: 'open',
      title: fill(TAP_WORDS.open, v),
      where,
      parts: [{ t: 'text', text: TAP_WORDS.openLine }],
      check: open,
    },
    {
      id: 'tap',
      title: fill(TAP_WORDS.tap, v),
      where,
      parts: [
        {
          t: 'node',
          node:
            current && !over ? (
              <TapNode enrollment={current} summary={summary} now={now} />
            ) : (
              <EnrollArt stage={current ? 'refused' : 'waiting'} />
            ),
        },
      ],
      check: tap,
    },
  ];
  return <Instructions label={TAP_WORDS.label} steps={steps} zone={zone} />;
}
