import type { KioskConfig } from '../../../shared/contracts/scan-kiosk.ts';
import { ScanApiError } from '../api/scan-api.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { ScanInput } from '../machine/types.ts';
import { scanId } from '../platform/id.ts';
import { watch } from '../type-switch/state.ts';
import type { KioskApi } from './api.ts';
import { type EffectEnv, runEffect } from './effects.ts';
import { guardKioskApi } from './guard.ts';
import { heartbeatBody, type KioskCameraState, type KioskHeartbeat } from './heartbeat.ts';
import { createKioskOffline, rosterQualifies } from './offline.ts';
import type { KioskOfflineStores } from './offline-store.ts';
import { cleanupOf, initialState, nextDeadline } from './reduce.ts';
import { reduce } from './reduce-flow.ts';
import { KIOSK_TIMING as T } from './timing.ts';
import type { KioskInput, KioskInputMethod } from './types.ts';

export interface KioskDeps {
  api: KioskApi;
  clock: ClockPort;
  scannerId: string;
  /** Where the offline queue and list are kept; memory when absent. */
  offlineStores?: KioskOfflineStores;
  newId?: () => string;
  camera?: () => KioskCameraState;
  battery?: () => Promise<KioskHeartbeat['battery']>;
  /** A call with no screen to tell failed. Classified by `code`; carries no guest data. */
  report?: (code: string, error: unknown) => void;
  /** The kiosk left kiosk mode: the owner of the app unpairs or reloads. */
  onExit?: () => void;
}

/** Only a dead connection means offline; a 4xx or 5xx answer proves the network is up. */
const unreachable = (error: unknown): boolean =>
  !(error instanceof ScanApiError) || error.status === 0;

/**
 * The kiosk's headless core: the reducer, one deadline timer, the heartbeat, the hub poll and the
 * offline list. State is memory only and is rebuilt by a reload; screens read it through
 * `subscribe` and `getState` and send events through `dispatch`.
 */
export function createKioskController(deps: KioskDeps) {
  const { clock } = deps;
  // Set synchronously by the first end of the kiosk (a gone answer or a staff exit); never re-armed.
  let ended = false;
  // The guard re-arms after a success; a gone answer is terminal here, so the controller ignores it after `ended`.
  const api = guardKioskApi(deps.api, () => {
    if (ended) return;
    ended = true;
    // Unpaired or revoked: the credentials are gone, so nothing can go up; the device keeps nothing.
    stopAll();
    void offline.wipe().finally(() => deps.onExit?.());
  });
  const newId = deps.newId ?? scanId;
  let state = initialState(null, clock.now());
  let listFresh = false;
  let cursor: string | null = null;
  let stopped = false;
  let abort = new AbortController();
  let lastScanId: string | null = null;
  let deadline: unknown = null;
  let beat: unknown = null;
  let poll: unknown = null;
  let configLoad: Promise<KioskConfig | null> | null = null;
  /** Counts pause and resume actions: a heartbeat answer older than the latest one is stale. */
  let haltSeq = 0;
  let beatFails = 0;
  let pollFails = 0;
  const listeners = new Set<() => void>();
  const pending = new Map<string, number>();

  const env: EffectEnv = {
    api,
    dispatch: (e) => dispatch(e),
    state: () => state,
    signal: () => abort.signal,
    newId,
    wait: (ms) => new Promise<void>((resolve) => clock.setTimeout(resolve, ms)),
    scanSent: (id) => {
      lastScanId = id;
    },
    report: (code, error) => deps.report?.(code, error),
    async offlineScan(epoch, code, method) {
      const key = newId();
      pending.set(key, epoch);
      const input: ScanInput = {
        id: key,
        at: clock.now(),
        method: method === 'hid' ? 'wedge' : method,
        code,
        sig: `c:${code}`,
      };
      await offline.decide(key, input, false);
    },
  };

  const offline = createKioskOffline({
    api,
    clock,
    scannerId: deps.scannerId,
    ...(deps.offlineStores ? { stores: deps.offlineStores } : {}),
    online: () => state.net.online,
    config: () => state.config,
    report: (code, error) => deps.report?.(code, error),
    onView(key, view) {
      const epoch = pending.get(key);
      pending.delete(key);
      if (epoch !== undefined) dispatch({ type: 'view', epoch, source: 'offline', view });
    },
    onList(fresh) {
      listFresh = fresh;
      dispatch({ type: 'roster', qualifies: fresh && rosterQualifies(state.config) });
    },
  });

  function arm() {
    if (deadline !== null) clock.clearTimeout(deadline);
    deadline = null;
    const at = nextDeadline(state);
    if (at === null || stopped) return;
    deadline = clock.setTimeout(() => dispatch({ type: 'tick' }), Math.max(0, at - clock.now()));
  }

  function dispatch(input: KioskInput) {
    const step = reduce(state, { ...input, now: clock.now() } as Parameters<typeof reduce>[1]);
    const changed = step.state !== state;
    const reconnected = !state.net.online && step.state.net.online;
    // A wipe moves the epoch: a guest request still in flight is cancelled, not just ignored.
    if (step.state.epoch !== state.epoch) {
      abort.abort();
      abort = new AbortController();
    }
    state = step.state;
    if (reconnected) offline.kick();
    arm();
    if (changed) for (const l of listeners) l();
    for (const fx of step.effects) void runEffect(fx, env);
  }

  const setOnline = (online: boolean) => {
    if (online !== state.net.online) {
      dispatch({ type: 'net', online });
    }
  };

  /** Never two loads at once: a caller during a load shares its answer. */
  function loadConfig(): Promise<KioskConfig | null> {
    configLoad ??= fetchConfig().finally(() => {
      configLoad = null;
    });
    return configLoad;
  }

  async function fetchConfig(): Promise<KioskConfig | null> {
    try {
      const config = await api.config();
      dispatch({ type: 'config', config });
      dispatch({ type: 'roster', qualifies: listFresh && rosterQualifies(config) });
      setOnline(true);
      return config;
    } catch (error) {
      deps.report?.('kiosk.config_failed', error);
      lapsed(error);
      return null;
    }
  }

  /** The plan no longer includes Kiosk: the screen is the closed slate until a call succeeds again. */
  function lapsed(error: unknown): void {
    if (error instanceof ScanApiError && error.code === 'FEATURE_NOT_INCLUDED')
      dispatch({ type: 'halt', halt: 'suspended' });
  }

  /** Doubles the wait per failure, up to `cap`. */
  const backoff = (base: number, fails: number, cap: number) => Math.min(base * 2 ** fails, cap);
  /** Only a dead connection or a 5xx says the server is struggling; a 4xx answer is not load. */
  const struggling = (error: unknown) =>
    !(error instanceof ScanApiError) || error.status === 0 || error.status >= 500;

  async function heartbeat() {
    try {
      const body = heartbeatBody(state, deps.camera?.() ?? 'unknown', await deps.battery?.());
      const seq = haltSeq;
      const res = await api.heartbeat(body);
      setOnline(true);
      beatFails = 0;
      if (seq === haltSeq)
        dispatch({
          type: 'halt',
          halt: res.paused ? 'paused' : state.halt === 'closed' ? 'closed' : null,
        });
      if (res.configEpoch !== state.config?.configEpoch) await loadConfig();
    } catch (error) {
      beatFails = struggling(error) ? beatFails + 1 : 0;
      deps.report?.('kiosk.heartbeat_failed', error);
      lapsed(error);
      if (unreachable(error)) setOnline(false);
    }
    if (!stopped)
      beat = clock.setTimeout(
        () => void heartbeat(),
        backoff(T.HEARTBEAT, beatFails, 4 * T.HEARTBEAT),
      );
  }

  async function pollOnce() {
    try {
      const snap = await api.live(cursor);
      cursor = snap.cursor ?? cursor;
      setOnline(true);
      pollFails = 0;
      for (const ev of snap.events) {
        if (ev.kind === 'handoff_opened') dispatch({ type: 'opened', id: ev.id });
        else if (ev.kind === 'paused') dispatch({ type: 'halt', halt: 'paused' });
        else if (ev.kind === 'resumed') dispatch({ type: 'halt', halt: null });
        else if (ev.kind === 'config_changed') await loadConfig();
      }
      const sc = state.screen;
      if (sc.s === 'help' && sc.requestId)
        dispatch({ type: 'helpView', epoch: state.epoch, view: await api.help(sc.requestId) });
    } catch (error) {
      pollFails = struggling(error) ? pollFails + 1 : 0;
      deps.report?.('kiosk.poll_failed', error);
      lapsed(error);
      if (unreachable(error)) setOnline(false);
    }
    if (!stopped)
      poll = clock.setTimeout(() => void pollOnce(), backoff(T.POLL, pollFails, 12 * T.POLL));
  }

  /** Runs a staff-menu call: every call keeps the menu awake. */
  async function staffCall<R>(call: () => Promise<R>): Promise<R> {
    dispatch({ type: 'touch' });
    return call();
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    dispatch,
    /** A pass read by the camera, the HID wedge or NFC. */
    read: (code: string, method: KioskInputMethod) => dispatch({ type: 'scan', code, method }),
    /** Loads the config, then the heartbeat, the hub poll and the list start. Resolves once the config is in. */
    async start() {
      while (!stopped && !(await loadConfig())) {
        await new Promise<void>((resolve) => clock.setTimeout(resolve, T.POLL));
      }
      if (stopped) return;
      await offline.reconcile();
      void offline.start();
      watch.flush = async () => {
        offline.kick();
        await offline.syncNow();
        // A cycle already running when this started may have read the queue before the last row landed.
        if ((await offline.queueRows()).length > 0) await offline.syncNow();
      };
      watch.pending = async () => (await offline.queueRows()).length;
      void heartbeat();
      poll = clock.setTimeout(() => void pollOnce(), T.POLL);
    },
    /** Raises the last refused pass scan to staff; false when there is none. */
    askAdmit() {
      if (!lastScanId) return false;
      dispatch({ type: 'open', to: 'admit', scanId: lastScanId });
      return true;
    },
    hosts: (q: string) => api.hosts(q),
    staff: {
      lookup: (q: string) => staffCall(() => api.staffLookup({ q })),
      /** The guest sees the answer: welcome, or the desk again. */
      async admit(body: Parameters<KioskApi['staffAdmit']>[0]) {
        const epoch = state.epoch;
        const view = await staffCall(() => api.staffAdmit(body));
        dispatch({ type: 'view', epoch, source: 'pass', view });
      },
      /** Pauses, then locks the menu so the slate shows. */
      async pause() {
        const epoch = state.epoch;
        await staffCall(() => api.staffPause());
        haltSeq++;
        dispatch({ type: 'halt', halt: 'paused' });
        if (state.epoch === epoch) dispatch({ type: 'done' });
      },
      async resume() {
        const epoch = state.epoch;
        await staffCall(() => api.staffResume());
        haltSeq++;
        dispatch({ type: 'halt', halt: null });
        // The menu may have timed out and a guest started a flow during the call: leave that alone.
        if (state.epoch === epoch) dispatch({ type: 'done' });
      },
      /** How many check-ins are still not sent after one more try: what an exit would drop. */
      async unsent() {
        await offline.syncNow();
        return (await offline.queueRows()).length;
      },
      async exit(pin: string) {
        // Send what is queued first: the exit revokes the device token, so nothing goes up after it.
        await offline.syncNow();
        await staffCall(() => api.staffExit({ pin }));
        if (ended) return;
        ended = true;
        // Staff confirmed the unsent check-ins go (see `unsent`); the count is the only thing logged.
        const left = (await offline.queueRows()).length;
        if (left > 0) deps.report?.('kiosk.exit_unsent_dropped', { count: left });
        await offline.wipe();
        deps.onExit?.();
      },
    },
    /** The page was hidden: typed text and a staff session do not wait for the idle limit. */
    hide() {
      const sc = state.screen;
      const typed = sc.s === 'lookup' || sc.s === 'code' || (sc.s === 'walkin' && !sc.sending);
      if (sc.s === 'staff' || typed) dispatch({ type: 'done' });
    },
    stop: stopAll,
  };

  function stopAll() {
    stopped = true;
    // What the screen on show had opened on the server (a handoff, a help request, a staff sign-in) ends with it.
    for (const fx of cleanupOf(state.screen)) void runEffect(fx, env);
    abort.abort();
    for (const t of [deadline, beat, poll]) if (t !== null) clock.clearTimeout(t);
    watch.flush = undefined;
    watch.pending = undefined;
    offline.dispose();
  }
}

export type KioskController = ReturnType<typeof createKioskController>;
