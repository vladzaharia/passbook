import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { EntityKind } from '../../../shared/tours/lesson-types.ts';
import type { EntityAdapter, EntityScope } from './adapter.ts';

/** How long changes are batched before the check runs again. */
export const OBSERVE_DEBOUNCE_MS = 120;
/** The longest a run can be put off by a page that never stops changing. */
export const OBSERVE_MAX_WAIT_MS = 500;

export interface ObserverDeps {
  qc: QueryClient;
  /** Every entity adapter by kind (the generated registry). */
  adapters: Readonly<Record<EntityKind, EntityAdapter>>;
  /** The kinds the current step's check reads; nothing else is refreshed. */
  kinds(): readonly EntityKind[];
  scope(): EntityScope | null;
  /** The check should run again: the cache moved, or a refresh landed. */
  onChange(): void;
  debounceMs?: number;
  maxWaitMs?: number;
  /** A refresh that failed; logged with a stable code, never thrown. */
  warn?(code: string, err: unknown): void;
}

export interface Observer {
  /** Ask for one re-run after the debounce (DOM and router events come in here). */
  trigger(): void;
  stop(): void;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether `key` starts with every part of `root`. */
function under(key: QueryKey, root: QueryKey): boolean {
  return root.length <= key.length && root.every((part, i) => same(part, key[i]));
}

// biome-ignore lint/suspicious/noConsole: the web has no client log; `lesson.refresh_failed` is the stable code
const logWarn = (code: string, err: unknown) => console.warn(code, err);

/**
 * Re-runs the current check when the data it reads moves: a successful query in a watched feature
 * cache, or any successful mutation. A mutation also refreshes the watched kinds into the lesson's own
 * keys, so the check sees the new row even when no page that lists it is mounted. All of it is
 * debounced into one run, and never put off for longer than `maxWaitMs`. A mutation that lands while
 * a refresh is in flight is refreshed again once that one settles, so a check never reads rows older
 * than the last write. The lesson's own writes (mutation keys starting with `lesson`) are not changes.
 */
export function createObserver(deps: ObserverDeps): Observer {
  const wait = deps.debounceMs ?? OBSERVE_DEBOUNCE_MS;
  const maxWait = deps.maxWaitMs ?? OBSERVE_MAX_WAIT_MS;
  const warn = deps.warn ?? logWarn;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstAt: number | null = null;
  let refresh = false;
  let running = false;
  let stopped = false;

  const watched = () =>
    deps
      .kinds()
      .map((kind) => deps.adapters[kind])
      .filter((a): a is EntityAdapter => a !== undefined);

  async function run() {
    timer = null;
    firstAt = null;
    // The run in flight reads `refresh` again when its fetch settles, then calls `onChange`.
    if (stopped || running) return;
    running = true;
    try {
      while (refresh) {
        refresh = false;
        const scope = deps.scope();
        if (!scope) break;
        const results = await Promise.allSettled(watched().map((a) => a.refresh(deps.qc, scope)));
        for (const r of results)
          if (r.status === 'rejected') warn('lesson.refresh_failed', r.reason);
        if (stopped) return;
      }
    } finally {
      running = false;
    }
    deps.onChange();
  }

  function trigger() {
    if (stopped) return;
    const now = Date.now();
    firstAt ??= now;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void run(), Math.min(wait, Math.max(firstAt + maxWait - now, 0)));
  }

  const offQueries = deps.qc.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (watched().some((a) => a.roots.some((root) => under(event.query.queryKey, root)))) trigger();
  });
  const offMutations = deps.qc.getMutationCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (event.mutation.options.mutationKey?.[0] === 'lesson') return;
    refresh = true;
    trigger();
  });

  return {
    trigger,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      offQueries();
      offMutations();
    },
  };
}
