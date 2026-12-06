import { KeyRound, Lock, ShieldAlert, ShieldCheck, ShieldHalf } from 'lucide-react';
import type { ReactNode } from 'react';
import { STEP_UP_COPY } from '@/shared/copy/step-up.ts';
import { ELEVATION_WINDOW_MS, type StepUpPhase } from '../lib/step-up.ts';
import './step-up.css';

type Shown = Exclude<StepUpPhase, 'idle'>;
const { band: BAND, facts: FACTS } = STEP_UP_COPY;

/** Band tone and words per state; break-glass asking is its own rose, striped band. */
export function bandFor(phase: Shown, breakGlass: boolean) {
  if (phase === 'asked' && breakGlass) {
    return { tone: 'rose', label: BAND.emergency, icon: KeyRound, note: BAND.skips } as const;
  }
  switch (phase) {
    case 'confirmed':
      return { tone: 'ok', label: BAND.elevated, icon: ShieldCheck, note: undefined } as const;
    case 'not_confirmed':
      return {
        tone: 'warn',
        label: BAND.notConfirmed,
        icon: ShieldAlert,
        note: undefined,
      } as const;
    case 'wrong_account':
      return {
        tone: 'warn',
        label: BAND.wrongAccount,
        icon: ShieldAlert,
        note: undefined,
      } as const;
    case 'failed':
      return { tone: 'bad', label: BAND.failed, icon: ShieldAlert, note: undefined } as const;
    default:
      return { tone: 'ask', label: BAND.check, icon: ShieldHalf, note: undefined } as const;
  }
}

/** A countdown ring, icon-sized: the share of the window left. */
export function CountdownRing({ fraction }: { fraction: number }) {
  const r = 7;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 18 18" className="size-[18px] shrink-0 -rotate-90" aria-hidden>
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity=".25"
        strokeWidth="2"
      />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(1, Math.max(0, fraction)))}
      />
    </svg>
  );
}

/** The top band: one slot, same height in every state; the buddy seats on its lower edge. */
export function StepUpBand({
  phase,
  breakGlass,
  leftMs,
  known,
}: {
  phase: Shown;
  breakGlass: boolean;
  leftMs: number;
  /** False while the session is not cached yet: the ring keeps its slot but stays empty. */
  known: boolean;
}) {
  const b = bandFor(phase, breakGlass);
  const Icon = b.icon;
  return (
    <div className="step-up-band" data-tone={b.tone}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="truncate">{b.label}</span>
      {phase === 'confirmed' ? (
        <span className={known ? undefined : 'invisible'}>
          <CountdownRing fraction={leftMs / ELEVATION_WINDOW_MS} />
        </span>
      ) : b.note ? (
        <span className="step-up-band-note">{b.note}</span>
      ) : null}
    </div>
  );
}

function Row({ k, children, hot }: { k: string; children: ReactNode; hot?: boolean }) {
  return (
    <div className="step-up-row" data-hot={hot ? '' : undefined}>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Action, account and destination: what is authorised, for whom, and where the window goes. */
export function StepUpFacts({
  phase,
  label,
  email,
  origin,
  validText,
  known,
}: {
  phase: Shown;
  label: string | undefined;
  email: string | null | undefined;
  /** What the sign-in window opens: the Polaris ID name, or the Console host for break-glass. */
  origin: string;
  /** Time left, shown on Confirmed in place of the destination. */
  validText: string;
  /** False while the session is not cached yet: values keep their slots but stay blank. */
  known: boolean;
}) {
  const wrong = phase === 'wrong_account';
  return (
    <dl className="step-up-facts" data-phase={phase}>
      {label ? <Row k={FACTS.action}>{label}</Row> : null}
      <Row k={wrong ? FACTS.use : FACTS.account} hot={wrong}>
        {known ? (email ?? '') : ''}
      </Row>
      {phase === 'confirmed' ? (
        <Row k={FACTS.valid}>
          <span className="font-mono tabular-nums">{known ? FACTS.left(validText) : ''}</span>
        </Row>
      ) : (
        <Row k={FACTS.opens}>
          <span className="step-up-chip" data-open={origin}>
            <Lock aria-hidden className="size-3 shrink-0" />
            <span className="truncate font-mono">{origin}</span>
          </span>
        </Row>
      )}
      {phase === 'waiting' ? <span className="step-up-tether" aria-hidden /> : null}
    </dl>
  );
}
