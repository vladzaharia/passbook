import type { SessionResponse } from '@/shared/contracts/session.ts';
import { STEP_UP_SECONDS } from '@/shared/sign-in.ts';

// A sensitive action answered STEP_UP_REQUIRED (or the caller asked ahead with `runFresh`): the dialog
// (a lazy chunk) asks the person to sign in again. Nothing is replayed on its own: when the caller
// registered a retry, Confirmed offers it as one click, and it re-runs the caller's intent, not a stored
// request. This store stays in the entry chunk and holds no React.
export const isStepUp = (error: unknown) => {
  const code = (error as { code?: string } | null)?.code;
  return code === 'STEP_UP_REQUIRED' || code === 'APP_SESSION_STEP_UP';
};

export type StepUpPhase =
  | 'idle'
  | 'asked'
  | 'waiting'
  | 'confirmed'
  | 'not_confirmed'
  | 'wrong_account'
  | 'failed';

export interface StepUpRetry {
  /** The caller's verb on the primary button: "Send invite", "Apply". */
  label: string;
  run: () => unknown;
}

export interface StepUpRequest {
  /** The server's sign-in URL; empty means the default Polaris ID start. */
  signInUrl?: string | undefined;
  /** A short noun phrase for the action: "Rotating the token". */
  label?: string | undefined;
  retry?: StepUpRetry | undefined;
}

export interface StepUpState {
  phase: StepUpPhase;
  signInUrl: string;
  label?: string;
  retry?: StepUpRetry;
  /** The attempt in flight (set while `waiting` and after). */
  attempt?: string;
}

const IDLE: StepUpState = { phase: 'idle', signInUrl: '' };
let state: StepUpState = IDLE;
const listeners = new Set<() => void>();

const set = (next: StepUpState) => {
  state = next;
  for (const listener of [...listeners]) listener();
};

/** Opens the dialog. A bare string (or undefined) is the server's `signInUrl`. */
export function requestStepUp(request?: string | StepUpRequest): void {
  const req: StepUpRequest = typeof request === 'object' ? request : { signInUrl: request };
  if (state.phase === 'waiting') return; // late refusals from calls already in flight
  if (state.phase === 'asked') {
    // The first action named stays until the dialog closes: Confirmed must run what the label says.
    if (!state.retry && (req.retry || req.label)) {
      set({
        ...state,
        ...(req.label ? { label: req.label } : {}),
        ...(req.retry ? { retry: req.retry } : {}),
      });
    }
    return;
  }
  set({
    phase: 'asked',
    signInUrl: req.signInUrl ?? '',
    ...(req.label ? { label: req.label } : {}),
    ...(req.retry ? { retry: req.retry } : {}),
  });
}

/** Moves the dialog to another state, keeping what the caller registered. Ignored once dismissed. */
export function setStepUpPhase(phase: Exclude<StepUpPhase, 'idle'>, attempt?: string): void {
  if (state.phase === 'idle') return;
  const { attempt: _, ...rest } = state;
  const next = attempt ?? state.attempt;
  set({ ...rest, phase, ...(next ? { attempt: next } : {}) });
}

/** Back from a full-page sign-in: Confirmed, with no retry (its closure went with the page). */
export function setStepUpReturned(): void {
  set({ phase: 'confirmed', signInUrl: '' });
}

export const dismissStepUp = () => set(IDLE);
export const stepUpState = () => state;
/** The sign-in URL while the dialog is open, else null. */
export const pendingStepUp = () => (state.phase === 'idle' ? null : state.signInUrl);
export const subscribeStepUp = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The one click: runs the caller's retry, once, and closes. Nothing else ever calls it. */
export async function runStepUpRetry(): Promise<void> {
  const retry = state.phase === 'confirmed' ? state.retry : undefined;
  dismissStepUp();
  await retry?.run();
}

// Where freshness is read from, registered by the app (the entry chunk has no query client of its own).
export interface StepUpSessionPort {
  read: () => SessionResponse | undefined;
  refetch: () => Promise<SessionResponse>;
}
let sessionPort: StepUpSessionPort | null = null;
export const setStepUpSession = (port: StepUpSessionPort | null) => {
  sessionPort = port;
};
export const stepUpSessionPort = () => sessionPort;

/** Margin so a window about to lapse mid-request counts as stale. */
export const STEP_UP_MARGIN_MS = 60_000;

export function isFreshSession(session: SessionResponse | undefined, now: number): boolean {
  if (!session?.authenticated || session.authTime == null) return false;
  return now - session.authTime < STEP_UP_SECONDS * 1000 - STEP_UP_MARGIN_MS;
}

export interface RunFreshOptions {
  label?: string;
  /** The verb on the Confirmed button; defaults to `label`. */
  retryLabel?: string;
  now?: () => number;
}

/**
 * For an action whose route always needs a recent sign-in: runs it when the session is fresh, else asks
 * first, with `run` as the one-click retry. A session it cannot read just runs (the server decides).
 */
export async function runFresh<T>(
  run: () => T | Promise<T>,
  opts: RunFreshOptions = {},
): Promise<T | undefined> {
  const session = sessionPort?.read();
  if (!session?.authenticated || isFreshSession(session, (opts.now ?? Date.now)())) return run();
  requestStepUp({
    signInUrl: session.amr === 'breakglass' ? '/auth/breakglass' : undefined,
    label: opts.label,
    retry: { label: opts.retryLabel ?? opts.label ?? '', run },
  });
  return undefined;
}

/** The last minute of the window: the header chip turns gold. */
export const ELEVATION_LAST_MS = 60_000;

/** The window a confirmed sign-in counts for: the same one `isFreshSession` applies. */
export const ELEVATION_WINDOW_MS = STEP_UP_SECONDS * 1000 - STEP_UP_MARGIN_MS;

/** When the session's last proven sign-in stops counting as recent (ms), or null when it never counted. */
export function elevationEndsAt(session: SessionResponse | undefined): number | null {
  if (!session?.authenticated || session.authTime == null) return null;
  return session.authTime + ELEVATION_WINDOW_MS;
}

/** Time left on the window, in ms, within [0, window] (a skewed clock cannot overshoot); 0 when lapsed or none. */
export function elevationLeftMs(session: SessionResponse | undefined, now: number): number {
  const ends = elevationEndsAt(session);
  return ends == null ? 0 : Math.min(ELEVATION_WINDOW_MS, Math.max(0, ends - now));
}

/** `m:ss`, rounding up so the last second still reads 0:01. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
