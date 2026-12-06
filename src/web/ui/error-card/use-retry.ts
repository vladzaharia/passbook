import { useCallback, useEffect, useRef, useState } from 'react';
import type { RetryMode } from '@/shared/errors/slugs.ts';

const BASE_SECONDS = 15;
const CAP_SECONDS = 120;
/** Automatic tries before the card stops and leaves the manual retry. */
export const MAX_AUTO_TRIES = 5;
const MEMORY_MS = 10 * 60_000;
const memoryKey = (path: string) => `pb-retry:${path}`;

/** Automatic tries already made for this page, kept across the remounts a retry causes. */
export function readTries(path: string, now = Date.now()): number {
  try {
    const raw = JSON.parse(sessionStorage.getItem(memoryKey(path)) ?? 'null') as {
      n?: number;
      at?: number;
    } | null;
    return raw &&
      typeof raw.n === 'number' &&
      typeof raw.at === 'number' &&
      now - raw.at < MEMORY_MS
      ? raw.n
      : 0;
  } catch {
    // Storage blocked or garbled (same as lib/session.ts): count from zero; the per-mount count still bounds the page.
    return 0;
  }
}

export function writeTries(path: string, n: number, now = Date.now()): void {
  try {
    if (n <= 0) sessionStorage.removeItem(memoryKey(path));
    else sessionStorage.setItem(memoryKey(path), JSON.stringify({ n, at: now }));
  } catch {
    // Not remembered: at worst the back-off restarts on the next mount.
  }
}

/** Exponential back-off, 15 s doubling to 120 s, with up to a quarter taken off for jitter. */
export function backoffSeconds(tries: number, random: () => number): number {
  const base = Math.min(CAP_SECONDS, BASE_SECONDS * 2 ** tries);
  return Math.max(1, Math.round(base * (1 - 0.25 * random())));
}

export interface RetryOptions {
  mode: RetryMode | null;
  /** A server's Retry-After (wait) or the first interval (auto). */
  seconds?: number | undefined;
  /** The time the service returns (until), in ms. */
  until?: number | undefined;
  untilText: string;
  hasStatusPage: boolean;
  onRetry: () => unknown;
  /** Keys the remembered try count (the page path); without it the count lives in the mount. */
  memory?: string | undefined;
  /** Source of jitter in [0, 1). */
  random?: (() => number) | undefined;
}

export interface RetryView {
  text: string;
  /** No countdown is running: the row keeps its space but is hidden. */
  idle: boolean;
  now: boolean;
  /** The primary action waits for the server's Retry-After. */
  held: boolean;
  wait: number;
  /** Restarts the drain bar. */
  key: number;
}

const IDLE: RetryView = { text: '', idle: true, now: false, held: false, wait: 0, key: 0 };

/**
 * The retry line of an error card. auto: count down, retry, back off 15 s doubling to 120 s with jitter, give up after MAX_AUTO_TRIES (kept across remounts). wait: hold the
 * primary action for Retry-After. until: a known return time. online: wait for the connection.
 * `say` is the live-region text: announced at the start and at the retry, not every second.
 */
export function useRetry(o: RetryOptions) {
  const [view, setView] = useState<RetryView>(IDLE);
  const [say, setSay] = useState('');
  const run = useRef<() => void>(() => {});
  const onRetry = useRef(o.onRetry);
  onRetry.current = o.onRetry;
  const random = useRef(o.random ?? Math.random);
  random.current = o.random ?? Math.random;
  const { mode, seconds, until, untilText, hasStatusPage, memory } = o;

  useEffect(() => {
    if (!mode) return;
    let attempt = memory && mode === 'auto' ? readTries(memory) : 0;
    let busy = false;
    let tick: number | undefined;
    let timer: number | undefined;
    const announce = (text: string) => setSay((prev) => (prev === text ? `${text} ` : text));
    const stop = () => {
      window.clearInterval(tick);
      window.clearTimeout(timer);
    };
    const show = (patch: Partial<RetryView>) =>
      setView((v) => ({ ...v, idle: false, now: false, held: false, wait: 0, ...patch }));
    const countdown = (total: number, label: string, held: boolean, end: () => void) => {
      stop();
      let left = total;
      setView((v) => ({
        text: `${label} ${left} s`,
        idle: false,
        now: false,
        held,
        wait: total,
        key: v.key + 1,
      }));
      announce(`${label} ${left} seconds`);
      tick = window.setInterval(() => {
        left -= 1;
        if (left > 0) setView((v) => ({ ...v, text: `${label} ${left} s` }));
        else {
          window.clearInterval(tick);
          end();
        }
      }, 1000);
    };
    const schedule = () => {
      busy = false;
      if (mode === 'auto') {
        if (attempt >= MAX_AUTO_TRIES) {
          show({ text: 'Stopped retrying' });
          announce('Stopped retrying. You can try again.');
          return;
        }
        const first = attempt === 0 && seconds ? seconds : undefined;
        countdown(first ?? backoffSeconds(attempt, random.current), 'Retrying in', false, retryNow);
      } else if (mode === 'wait') {
        countdown(seconds ?? 30, 'Try again in', true, () => {
          setView((v) => ({ ...v, idle: true, held: false }));
          announce('You can try again');
        });
      } else if (mode === 'until') {
        show({
          text: untilText
            ? `Back at ${untilText}`
            : hasStatusPage
              ? 'Return time on the status page'
              : 'No return time yet',
        });
        const ms = until === undefined ? -1 : until - Date.now();
        if (ms > 0 && ms < 2147483647) timer = window.setTimeout(retryNow, ms);
      } else show({ text: 'Waiting for a connection' });
    };
    function retryNow() {
      if (busy) return;
      busy = true;
      stop();
      attempt += 1;
      if (memory && mode === 'auto') writeTries(memory, attempt);
      show({ text: 'Retrying…', now: true });
      announce('Retrying now');
      const result = onRetry.current();
      if (result instanceof Promise) void result.then(schedule, schedule);
      else timer = window.setTimeout(schedule, 1200);
    }
    run.current = retryNow;
    schedule();
    if (mode === 'online') window.addEventListener('online', retryNow);
    return () => {
      stop();
      window.removeEventListener('online', retryNow);
      run.current = () => {};
    };
  }, [mode, seconds, until, untilText, hasStatusPage, memory]);

  const retryNow = useCallback(() => {
    if (o.mode) run.current();
    else void onRetry.current();
  }, [o.mode]);
  return { view, say, retryNow };
}
