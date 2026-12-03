import {
  isStepUpMessage,
  STEP_UP_CHANNEL,
  STEP_UP_DONE_PATH,
  type StepUpOutcome,
} from '@/shared/step-up-window.ts';
import {
  setStepUpPhase,
  setStepUpReturned,
  stepUpSessionPort,
  stepUpState,
  subscribeStepUp,
} from './step-up.ts';
import { saveDraft } from './step-up-draft.ts';
import { stepUpExit, stepUpHref } from './step-up-exit.ts';

const RETURNED_KEY = 'passbook:step-up:returned';
const WINDOW_NAME = 'passbook-step-up';
const WINDOW_FEATURES = 'popup,width=480,height=720';
/** The server accepts a callback this long after the start (oidc-handlers), so a check does too. */
const CLOCK_SLACK_MS = 120_000;

/** The native shell's system sign-in sheet (P9 fills it in). It reloads the webview at `next` on success. */
export interface StepUpNativeBridge {
  signIn: (next: string) => void;
}
let nativeBridge: StepUpNativeBridge | null = null;
export const setStepUpNativeBridge = (bridge: StepUpNativeBridge | null) => {
  nativeBridge = bridge;
};

/** Seams for tests: jsdom has no usable `window.open`, `BroadcastChannel` or clock control. */
export const stepUpWindowDeps = {
  open: (href: string): Window | null => window.open(href, WINDOW_NAME, WINDOW_FEATURES),
  channel: (): Pick<BroadcastChannel, 'close' | 'onmessage'> =>
    new BroadcastChannel(STEP_UP_CHANNEL),
  now: (): number => Date.now(),
  newAttempt: (): string => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  },
};

const here = () => `${window.location.pathname}${window.location.search}`;

function leave(next: string, signInUrl: string): void {
  saveDraft(here());
  try {
    sessionStorage.setItem(RETURNED_KEY, '1');
  } catch {
    // Storage blocked: the dialog just does not say Confirmed on return.
  }
  // The system sheet cannot take a break-glass key: that sign-in is a web page.
  if (nativeBridge && !signInUrl.startsWith('/auth/breakglass')) nativeBridge.signIn(next);
  else stepUpExit.go(stepUpHref(signInUrl, next));
}

/** The sheet came back without a sign-in: a later reload must not show Confirmed. */
export function clearStepUpReturn(): void {
  try {
    sessionStorage.removeItem(RETURNED_KEY);
  } catch {
    // Nothing was stored.
  }
}

/** True once after a full-page sign-in returned; the dialog then opens in Confirmed (without a retry). */
export function consumeStepUpReturn(): boolean {
  try {
    const was = sessionStorage.getItem(RETURNED_KEY) === '1';
    sessionStorage.removeItem(RETURNED_KEY);
    if (was) setStepUpReturned();
    return was;
  } catch {
    return false;
  }
}

let stopActive: (() => void) | null = null;

/**
 * The person clicked Continue (or Open again): sign in in a separate window and keep this page as it is.
 * Call from the click handler, synchronously, so the window is not blocked. A blocked window, or a
 * native shell, takes the full-page redirect instead, with the draft kept.
 */
export function startStepUpSignIn(): void {
  const { signInUrl } = stepUpState();
  stopActive?.();
  stopActive = null;
  if (nativeBridge) {
    leave(here(), signInUrl);
    return;
  }
  const attempt = stepUpWindowDeps.newAttempt();
  const startedAt = stepUpWindowDeps.now();
  const next = `${STEP_UP_DONE_PATH}?a=${attempt}`;
  const popup = stepUpWindowDeps.open(stepUpHref(signInUrl, next));
  if (!popup) {
    leave(here(), signInUrl);
    return;
  }

  const port = stepUpSessionPort();
  // Who is signed in now, read before the person can sign in as someone else.
  const before: Promise<string | undefined> = (async () => {
    const s = port?.read() ?? (await port?.refetch());
    return s?.authenticated ? s.user.id : undefined;
  })().catch(() => undefined);
  setStepUpPhase('waiting', attempt);

  let active = true;
  // Asks the server, never the message: same user and a sign-in newer than this click.
  const verify = async (final: boolean) => {
    if (!active || !port) return;
    try {
      const [beforeId, session] = await Promise.all([before, port.refetch()]);
      if (!active) return;
      if (!session.authenticated || !beforeId) return setStepUpPhase('failed');
      if (session.user.id !== beforeId) return setStepUpPhase('wrong_account');
      if (session.authTime != null && session.authTime >= startedAt - CLOCK_SLACK_MS) {
        stop();
        return setStepUpPhase('confirmed');
      }
      // A focus check that finds nothing yet keeps waiting; only a finished attempt says no.
      if (final) setStepUpPhase('not_confirmed');
    } catch {
      if (active && final) setStepUpPhase('failed');
    }
  };
  const answer = (outcome: StepUpOutcome) => {
    if (outcome === 'done') void verify(true);
    else setStepUpPhase(outcome === 'wrong_account' ? 'wrong_account' : 'not_confirmed');
  };

  const channel = stepUpWindowDeps.channel();
  channel.onmessage = (event: MessageEvent) => {
    if (event.origin && event.origin !== window.location.origin) return;
    if (!isStepUpMessage(event.data) || event.data.a !== attempt) return;
    answer(event.data.outcome);
  };
  const onFocus = () => void verify(false);
  window.addEventListener('focus', onFocus);
  const unsubscribe = subscribeStepUp(() => {
    // Dismissed, or another attempt took over.
    if (stepUpState().phase === 'idle' || stepUpState().attempt !== attempt) stop();
  });
  function stop() {
    if (!active) return;
    active = false;
    channel.close();
    window.removeEventListener('focus', onFocus);
    unsubscribe();
    if (stopActive === stop) stopActive = null;
  }
  stopActive = stop;
}
