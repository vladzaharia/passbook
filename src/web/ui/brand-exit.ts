import { LOGO_OUT_MS, SNAP_MS, TUCK_MS } from '@/web/lib/brand-timing.ts';
import { prefersReducedMotion } from '@/web/lib/motion.ts';
import { loadBrandMotion } from './use-brand-motion.ts';

/** Why the Buddy or the logo is leaving: Snap is for these two only, and at most once a session. */
export type GoodbyeReason = 'sign-out' | 'ask-buddy' | 'other';

const SNAP_KEY = 'wallet-buddy-snap';
let snapped = false;

function snapSpent(): boolean {
  if (snapped) return true;
  try {
    return sessionStorage.getItem(SNAP_KEY) !== null;
  } catch {
    return false;
  }
}

function spendSnap() {
  snapped = true;
  try {
    sessionStorage.setItem(SNAP_KEY, '1');
  } catch {
    // The module flag still holds for this page load.
  }
}

const visible = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/**
 * Plays the goodbye and resolves when it ends (or at once: reduced motion, no mark to move, the
 * chunk missing). A Buddy on screen leaves by Snap on sign-out and on dismissing Ask Buddy, the
 * first time in a session; every other exit, and every later one, is Tuck. With no Buddy, a
 * sign-out plays the logo out. Callers continue on the promise.
 */
export async function sayGoodbye(reason: GoodbyeReason): Promise<void> {
  if (typeof matchMedia !== 'function' || prefersReducedMotion()) return;
  const buddy = [...document.querySelectorAll<SVGSVGElement>('[data-buddy] svg')].find(visible);
  const logo = [...document.querySelectorAll<SVGSVGElement>('svg.wl-mark')].find(visible);
  const target = buddy ?? (reason === 'sign-out' ? logo : undefined);
  if (!target) return;
  const kind = buddy ? (reason !== 'other' && !snapSpent() ? 'snap' : 'tuck') : 'out';
  // One cap for the chunk and the motion together: the goodbye's own length, never longer.
  const cap = { snap: SNAP_MS, tuck: TUCK_MS, out: LOGO_OUT_MS }[kind];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const capped = new Promise<void>((r) => {
    timer = setTimeout(r, cap);
  });
  const play = loadBrandMotion().then((m) => {
    if (!m) return;
    // The Snap is spent when it starts, after its chunks load: a failed load leaves it for later.
    if (kind === 'snap') return m.playBuddy(target, 'snap', spendSnap);
    return buddy ? m.playBuddy(target, 'tuck') : m.playLogo(target, 'out');
  });
  try {
    await Promise.race([play.catch(() => {}), capped]);
  } finally {
    clearTimeout(timer);
  }
}
