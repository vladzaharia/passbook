import { useCallback, useEffect, useRef, useState } from 'react';
import type { RetryMode } from '@/shared/errors/slugs.ts';

const BACKOFF = [15, 30, 60];

export interface RetryOptions {
  mode: RetryMode | null;
  /** A server's Retry-After (wait) or the first interval (auto). */
  seconds?: number | undefined;
  /** The time the service returns (until), in ms. */
  until?: number | undefined;
  untilText: string;
  hasStatusPage: boolean;
  onRetry: () => unknown;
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
 * The retry line of an error card. auto: count down, retry, back off 15, 30, 60 s. wait: hold the
 * primary action for Retry-After. until: a known return time. online: wait for the connection.
 * `say` is the live-region text: announced at the start and at the retry, not every second.
 */
export function useRetry(o: RetryOptions) {
  const [view, setView] = useState<RetryView>(IDLE);
  const [say, setSay] = useState('');
  const run = useRef<() => void>(() => {});
  const onRetry = useRef(o.onRetry);
  onRetry.current = o.onRetry;
  const { mode, seconds, until, untilText, hasStatusPage } = o;

  useEffect(() => {
    if (!mode) return;
    let attempt = 0;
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
        const first = attempt === 0 && seconds ? seconds : undefined;
        countdown(
          first ?? BACKOFF[Math.min(attempt, BACKOFF.length - 1)] ?? 60,
          'Retrying in',
          false,
          retryNow,
        );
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
  }, [mode, seconds, until, untilText, hasStatusPage]);

  const retryNow = useCallback(() => {
    if (o.mode) run.current();
    else void onRetry.current();
  }, [o.mode]);
  return { view, say, retryNow };
}
