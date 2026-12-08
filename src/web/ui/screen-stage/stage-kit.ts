import { FLOURISH_GAP_MS, GOLD_GAP_MS, GOLD_ODDS, LOOP_CAP_MS } from './budget.ts';
import type { RigScreenHandle, ScreenKeep } from './types.ts';

type After = (ms: number, fn: () => void) => void;

/** The stage's one stable failure log (the web has no client log). */
export function stageError(code: string, surface: string, slug?: string) {
  // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
  console.error(`screen_stage.${code}`, { surface, slug });
}

/** The board's seeded random (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const hits = (a: Omit<ScreenKeep, 'kind'>, k: ScreenKeep) =>
  a.x < k.x + k.w && a.x + a.w > k.x && a.y < k.y + k.h && a.y + a.h > k.y;

/**
 * The keep-out net: hides every moving prop (`.es-p` that is not part of the set) touching a keep
 * until it clears. Class toggles only. Returns how many it newly hid.
 */
export function cullKeeps(root: Element, stage: Element, keeps: readonly ScreenKeep[]): number {
  if (!keeps.length) return 0;
  const s = stage.getBoundingClientRect();
  let n = 0;
  for (const el of root.querySelectorAll('.es-p:not(.set)')) {
    const r = el.getBoundingClientRect();
    const a = { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
    const bad = r.width > 0 && keeps.some((k) => hits(a, k));
    if (bad && !el.classList.contains('cull')) n++;
    el.classList.toggle('cull', bad);
  }
  return n;
}

/**
 * Lively reactions sometimes add a flourish, rarely a golden one: only on a quiet scan, never two
 * in a row, at most one flourish in 30 s and one gold in 10 min. `eligible` is false for idle.
 */
export function createRewards(rng: () => number) {
  let lastFlourish = -1e9,
    lastGold = -1e9,
    prev = false;
  return (t: number, eligible: boolean) => {
    const ok = eligible && !prev && t - lastFlourish >= FLOURISH_GAP_MS;
    const gold = ok && t - lastGold >= GOLD_GAP_MS && rng() < (1 / GOLD_ODDS) * 4;
    const flourish = !gold && ok && rng() < 0.6;
    if (gold) lastGold = t;
    if (gold || flourish) lastFlourish = t;
    prev = gold || flourish;
    return { flourish, gold };
  };
}

/** The act in progress finishes, no new one starts, blinks stop, then `hold` runs. Never a pause mid-act. */
export function calmThen(h: RigScreenHandle, alive: () => boolean, after: After, hold: () => void) {
  h.calm(true);
  const wait = () => {
    if (!alive()) return;
    if (h.busy()) return void after(100, wait);
    h.blink(false);
    after(400, hold);
  };
  wait();
}

/** From `from` ms, lets `count` gags play (rising edges of busy()), at most 60 s, then calls `done`. */
export function countGags(
  h: RigScreenHandle,
  alive: () => boolean,
  after: After,
  time: () => number,
  g: { count: number; from: number },
  done: () => void,
) {
  let seen = 0,
    was = false;
  const t0 = time() + g.from;
  const poll = () => {
    if (!alive()) return;
    const on = h.busy();
    if (on && !was) seen++;
    was = on;
    if ((seen >= g.count && !on) || time() - t0 > LOOP_CAP_MS) return done();
    after(100, poll);
  };
  after(g.from, poll);
}
