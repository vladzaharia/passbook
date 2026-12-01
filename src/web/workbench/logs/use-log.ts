import { useCallback, useEffect, useRef, useState } from 'react';
import type { RequestLogEntry } from '../../../shared/contracts/developer.ts';
import { LOGS_BENCH_COPY } from '../../../shared/copy/developers-bench-logs.ts';
import { pacer } from '../../lib/poll-hold.ts';
import { useToolApi } from '../../lib/tool-api.tsx';
import { useKeyRevision } from '../host/key-revision.ts';
import { refusingApi } from '../host/refusing.ts';
import { type Cursor, type Page, readLog } from './api.ts';
import { type LogFilters, queryOf } from './model.ts';

/** How often the log asks for newer calls while the tab is in view. Reading the log is never logged itself. */
export const POLL_MS = 4000;
/** Ten quiet minutes and it stops asking; Resume starts it again. */
export const IDLE_MS = 10 * 60_000;
/** A new row keeps its accent this long. */
const FRESH_MS = 4000;
/** A path typed in the search asks after this pause. */
const TYPE_MS = 250;

export type LogPhase = 'loading' | 'ready' | 'failed';

/** `value`, after it has held still for `ms`; the first value is immediate. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * The request log under the address's filters: the first page, more by cursor, and a listener that asks
 * for newer calls every few seconds while the tab is in view and stops after ten quiet minutes. A refetch
 * keeps the old rows (`busy` dims them) until the new ones land.
 */
export function useLog(filters: LogFilters) {
  const api = useToolApi();
  // On a cold load the page can mount before the session's token host is ready: the refusing client would
  // fail the first read for good, so the list stays loading until a real client arrives.
  const live = (api as unknown) !== refusingApi;
  const query = JSON.stringify([queryOf(filters), filters.tab === 'errors']);
  const settled = useSettled(query, TYPE_MS);
  const [phase, setPhase] = useState<LogPhase>('loading');
  const [error, setError] = useState<unknown>(null);
  const [items, setItems] = useState<RequestLogEntry[]>([]);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [capped, setCapped] = useState<Page['capped']>(null);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [paused, setPaused] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [retries, setRetries] = useState(0);
  const run = useRef(0);
  const wake = useRef<() => void>(() => undefined);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const newest = useRef<string | null>(null);
  const quietSince = useRef(Date.now());
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const latest = useRef({ settled, cursor });
  latest.current = { settled, cursor };
  const apiRef = useRef(api);
  apiRef.current = api;

  const failed = useRef(false);
  failed.current = phase === 'failed';
  const revision = useKeyRevision();
  // A key was made after the read failed on the 409: read again with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` is the trigger
  useEffect(() => {
    if (failed.current) setRetries((n) => n + 1);
  }, [revision]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `retries` is the Retry button's nudge.
  useEffect(() => {
    if (!live) return;
    const mine = ++run.current;
    setBusy(true);
    readLog(apiRef.current, filtersRef.current).then(
      (page) => {
        if (mine !== run.current) return;
        setBusy(false);
        newest.current = page.items[0]?.id ?? null;
        setItems(page.items);
        setCursor(page.cursor);
        setCapped(page.capped);
        setFresh(new Set());
        setPhase('ready');
        // Changing the view is activity: a paused listener starts again.
        quietSince.current = Date.now();
        if (pausedRef.current) wake.current();
      },
      (failure: unknown) => {
        // The list says it did not load; Retry reads again. A gone session is the shell's banner.
        if (mine !== run.current) return;
        setBusy(false);
        setError(failure);
        setPhase('failed');
      },
    );
    // `settled` is the filters after their pause: the read follows it.
  }, [settled, retries, live]);

  const loadMore = useCallback(async () => {
    const { cursor: at } = latest.current;
    if (!at) return;
    const mine = run.current;
    setMore(true);
    let page: Page;
    try {
      page = await readLog(apiRef.current, filtersRef.current, { cursor: at });
    } catch {
      // The rows stay; Show more is there to try again.
      if (mine === run.current) setMore(false);
      return;
    }
    if (mine !== run.current) return;
    setMore(false);
    setItems((all) => {
      const have = new Set(all.map((r) => r.id));
      return [...all, ...page.items.filter((r) => !have.has(r.id))].sort(
        (a, b) => b.at - a.at || (a.id < b.id ? 1 : -1),
      );
    });
    setCursor(page.cursor);
  }, []);

  const ready = phase === 'ready';
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clearFresh: ReturnType<typeof setTimeout>[] = [];
    const pace = pacer('logs', POLL_MS);
    const schedule = (wait = POLL_MS) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(() => void tick(), wait);
    };
    async function tick() {
      if (stopped || document.visibilityState !== 'visible') return;
      if (Date.now() - quietSince.current > IDLE_MS) return setPaused(true);
      const mine = run.current;
      let failure: unknown;
      const page = await readLog(apiRef.current, filtersRef.current, {
        after: newest.current,
      }).catch((error: unknown) => {
        failure = error;
        return null;
      });
      if (!stopped && mine === run.current && page) {
        const have = new Set(itemsRef.current.map((r) => r.id));
        const added = page.items.filter((r) => !have.has(r.id));
        newest.current = page.items[0]?.id ?? newest.current;
        if (added.length > 0) {
          quietSince.current = Date.now();
          setItems((all) => [...added, ...all.filter((r) => !added.some((a) => a.id === r.id))]);
          setFresh(new Set(added.map((r) => r.requestId)));
          setAnnounce(LOGS_BENCH_COPY.fresh(added.length));
          clearFresh.push(setTimeout(() => setFresh(new Set()), FRESH_MS));
        }
      }
      schedule(pace.after(failure));
    }
    wake.current = () => {
      if (document.visibilityState !== 'visible' || stopped) return;
      if (Date.now() - quietSince.current > IDLE_MS) return setPaused(true);
      setPaused(false);
      void tick();
    };
    const onVisible = () => wake.current();
    document.addEventListener('visibilitychange', onVisible);
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      pace.stop();
      for (const t of clearFresh) clearTimeout(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ready]);
  const resume = useCallback(() => {
    quietSince.current = Date.now();
    setPaused(false);
    wake.current();
  }, []);

  return {
    phase,
    error,
    items,
    capped,
    busy,
    more,
    hasMore: cursor !== null,
    refresh: () => setRetries((n) => n + 1),
    loadMore,
    fresh,
    paused,
    resume,
    announce,
    retry: () => {
      setPhase('loading');
      setRetries((n) => n + 1);
    },
  };
}
