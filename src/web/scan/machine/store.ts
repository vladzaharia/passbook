/**
 * The scan store: holds the state, runs the reducer, executes its commands over injected ports,
 * re-arms one timer for the next deadline, and keeps the buddy's delayed beat.
 */

import type { ScanCounts, ScannerSettings } from '../../../shared/contracts/scan.ts';
import { offlineModeOf } from '../../../shared/scan-offline.ts';
import { SCAN_TIMING } from '../timing.ts';
import { accessBeat, type MachineEvent } from './access-events.ts';
import { createRunner } from './commands.ts';
import { nextDeadline } from './deadlines.ts';
import { createDraftSync } from './draft-sync.ts';
import { type CheckInProof, manualCheckIn } from './manual-check-in.ts';
import type { ScanDeps } from './ports.ts';
import { type ScanView, viewOf } from './present.ts';
import { reduce } from './reduce.ts';
import type { BuddyBeat, Card, Cmd, ScanState } from './types.ts';

export interface ScanSnapshot {
  state: ScanState;
  view: ScanView;
  /** The store clock at the last change. Views derive time-based hints from it. */
  now: number;
}

export interface ScanStore {
  getSnapshot(): ScanSnapshot;
  subscribe(listener: () => void): () => void;
  dispatch(event: MachineEvent): void;
  checkIn(card: Card, actionId: string, proof?: CheckInProof): void;
  configure(settings: ScannerSettings, counts: ScanCounts): boolean;
  /** Resends unsure entries now (also runs on a timer, on online and on visible). */
  retryUnsure(): void;
  dispose(): void;
}

/** Beats at the read start at once; result beats wait `BEAT_DELAY` after the verdict. */
/** `relent` starts at once: its own first 150 ms is the "oh" before the grant's beat. */
const IMMEDIATE: ReadonlySet<BuddyBeat | 'cut'> = new Set([
  'cut',
  'lock',
  'look',
  accessBeat('relent'),
]);

export function createScanStore(deps: ScanDeps, initial: ScanState): ScanStore {
  let state = initial;
  let visible = true;
  let shown: { beat: BuddyBeat | null; key: string } = { beat: null, key: '0' };
  let beatCount = 0;
  let beatTimer: unknown = null;
  let tickTimer: unknown = null;
  let retryTimer: unknown = null;
  let pollTimer: unknown = null;
  let snapshot: ScanSnapshot | null = null;
  let disposed = false;
  let busy = false;
  const queue: MachineEvent[] = [];
  const listeners = new Set<() => void>();

  const publish = () => {
    snapshot = null;
    for (const l of listeners) l();
  };

  const drafts = createDraftSync(deps);
  const runner = createRunner(deps, {
    state: () => state,
    dispatch: (e) => dispatch(e),
    beat: (beat) => setBeat(beat),
  });

  function setBeat(beat: BuddyBeat | 'cut') {
    if (beatTimer !== null) deps.clock.clearTimeout(beatTimer);
    beatTimer = null;
    const apply = () => {
      beatTimer = null;
      shown = { beat: beat === 'cut' ? null : beat, key: String(++beatCount) };
      publish();
    };
    if (IMMEDIATE.has(beat) || SCAN_TIMING.BEAT_DELAY === 0) apply();
    else beatTimer = deps.clock.setTimeout(apply, SCAN_TIMING.BEAT_DELAY);
  }

  function rearm() {
    if (tickTimer !== null) deps.clock.clearTimeout(tickTimer);
    tickTimer = null;
    const now = deps.clock.now();
    const at = nextDeadline(state, now, runner.ownsReviewDeadline());
    if (at !== null && !disposed)
      tickTimer = deps.clock.setTimeout(
        () => {
          tickTimer = null;
          dispatch({ type: 'tick' });
        },
        Math.max(at - now, 16),
      );
    const wantsRetry = state.unsure.some((u) => u.state === 'retrying') && state.online;
    if (wantsRetry && retryTimer === null && !disposed)
      retryTimer = deps.clock.setTimeout(() => {
        retryTimer = null;
        retry();
        rearm();
      }, SCAN_TIMING.UNSURE_RETRY_EVERY);
    const wantsPoll =
      deps.api.stats !== undefined &&
      state.started &&
      state.online &&
      state.block === null &&
      visible;
    if (wantsPoll && pollTimer === null && !disposed)
      pollTimer = deps.clock.setTimeout(() => {
        pollTimer = null;
        poll();
        rearm();
      }, SCAN_TIMING.COUNTS_POLL);
  }

  function poll() {
    // Also the keep-warm request: it runs while the loop is paused or showing a verdict, so the
    // connection never idles out. Only a ready door takes its counts.
    if (!visible || state.block !== null || !deps.api.stats) return;
    const ac = new AbortController();
    const { dayStart } = deps.base();
    deps.api
      .stats({ signal: ac.signal, ...(dayStart !== undefined ? { dayStart } : {}) })
      .then((counts) => {
        if (state.loop.s === 'ready') dispatch({ type: 'counts', counts });
      })
      .catch((error: unknown) => {
        // A 409 (configuration or staff changed) was already reloaded by the API; the next poll retries.
        const info = deps.toFail(error);
        if (info.error === 'revoked' || info.error === 'suspended' || info.error === 'signed_out')
          dispatch({ type: 'fail', key: '', ...info });
      });
  }

  function retry() {
    runner.retryUnsure().catch((error: unknown) => {
      // A retry that cannot even start is not worth a verdict: the next round tries again.
      void error;
    });
  }

  function dispatch(event: MachineEvent) {
    if (disposed) return;
    if (deps.visit?.active()) {
      if (event.type === 'cancel' || event.type === 'dismiss') {
        deps.visit.cancel();
        return;
      }
      if (
        (event.type === 'visible' && !event.visible) ||
        (event.type === 'online' && !event.online) ||
        (event.type === 'fail' &&
          ['revoked', 'suspended', 'signed_out', 'staff_required'].includes(event.error))
      )
        deps.visit.cancel();
      else if (
        ![
          'online',
          'visible',
          'focus',
          'reader',
          'camera',
          'tick',
          'counts',
          'offline.status',
        ].includes(event.type)
      )
        return;
    }
    queue.push(event);
    if (busy) return;
    busy = true;
    try {
      while (queue.length > 0) {
        const next = queue.shift() as MachineEvent;
        if (next.type === 'visible') visible = next.visible;
        const before = state;
        const result = reduce(state, next, {
          now: deps.clock.now(),
          id: deps.ids.id,
          privateReview: runner.ownsReviewDeadline(),
        });
        state = result.state;
        if (before.block !== 'revoked' && state.block === 'revoked') {
          deps.wipe();
          deps.unsure.clear().catch((error: unknown) => void error);
        }
        runner.run(result.cmds as Cmd[]);
        drafts.observe(state, result.cmds);
        if ((next.type === 'online' && next.online) || (next.type === 'visible' && next.visible))
          retry();
      }
    } finally {
      busy = false;
    }
    rearm();
    publish();
  }

  const stopWatching = deps.visit?.subscribe(() => {
    if (state.loop.s !== 'member' || !state.loop.partyReady) return;
    // A matched review hands the operation back to the party dock. Keep it
    // mounted for the receipt, then resume ordinary member-card expiry.
    if (!deps.visit?.active()) state = { ...state, lastActivity: deps.clock.now() };
    rearm();
  });
  rearm();

  return {
    getSnapshot() {
      snapshot ??= { state, view: viewOf(state, shown), now: deps.clock.now() };
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispatch,
    configure(settings, counts) {
      if (disposed || busy || state.overlay || state.loop.s !== 'ready') return false;
      const changed = state.counts?.configRev !== counts.configRev;
      const reader = settings.reader;
      state = {
        ...state,
        posture: settings.flow === 'choose' ? 'desk' : 'door',
        reader: { ...state.reader, kind: reader },
        offline: { ...state.offline, mode: offlineModeOf(settings) },
        counts,
        armed: changed ? null : state.armed,
        ignore: changed ? [] : state.ignore,
        camera:
          reader !== 'none' ? 'disabled' : state.reader.kind !== 'none' ? 'off' : state.camera,
      };
      rearm();
      publish();
      return true;
    },
    checkIn(card, actionId, proof) {
      if (disposed || busy || deps.visit?.active()) return;
      if (proof && (deps.pin?.get() || state.scope.direction === 'out' || deps.base().scope))
        return;
      const result = manualCheckIn(
        state,
        card,
        actionId,
        { now: deps.clock.now(), id: deps.ids.id },
        proof,
      );
      state = result.state;
      runner.run(result.cmds);
      rearm();
      publish();
    },
    retryUnsure: retry,
    dispose() {
      disposed = true;
      stopWatching?.();
      deps.visit?.cancel();
      for (const t of [beatTimer, tickTimer, retryTimer, pollTimer])
        if (t !== null) deps.clock.clearTimeout(t);
      drafts.dispose();
      listeners.clear();
    },
  };
}
