import { ScanApiError } from '../api/scan-api.ts';
import type { KioskApi } from './api.ts';
import { type KioskDeps, unreachable } from './controller-deps.ts';
import { heartbeatBody } from './heartbeat.ts';
import { heartbeatHalt } from './heartbeat-halt.ts';
import { createBeatTrigger } from './heartbeat-trigger.ts';
import { heartbeatScreen } from './reduce.ts';
import { KIOSK_TIMING as T } from './timing.ts';
import type { KioskInput, KioskState } from './types.ts';

/** What the loops need from the controller. */
export interface LoopHost {
  deps: KioskDeps;
  api: KioskApi;
  state: () => KioskState;
  dispatch: (input: KioskInput) => void;
  setOnline: (online: boolean) => void;
  loadConfig: () => Promise<unknown>;
  lapsed: (error: unknown) => void;
  stopped: () => boolean;
  /** Counts pause and resume actions: a heartbeat answer older than the latest one is stale. */
  haltSeq: () => number;
}

/** Doubles the wait per failure, up to `cap`. */
const backoff = (base: number, fails: number, cap: number) => Math.min(base * 2 ** fails, cap);
/** Only a dead connection or a 5xx says the server is struggling; a 4xx answer is not load. */
const struggling = (error: unknown) =>
  !(error instanceof ScanApiError) || error.status === 0 || error.status >= 500;

/** The heartbeat loop and the hub poll loop, each a self-rearming timer with its own backoff. */
export function createKioskLoops(h: LoopHost) {
  const { deps, api, dispatch } = h;
  const { clock } = deps;
  let beat: unknown = null;
  let poll: unknown = null;
  let cursor: string | null = null;
  let beatFails = 0;
  let pollFails = 0;

  const beatTrigger = createBeatTrigger(
    clock,
    () => heartbeatScreen(h.state()),
    () => !h.stopped() && beatFails === 0 && h.state().net.online,
    () => void heartbeat(),
  );

  async function heartbeat() {
    if (beat !== null) clock.clearTimeout(beat);
    beatTrigger.begin(heartbeatScreen(h.state()));
    try {
      const body = heartbeatBody(h.state(), deps.camera?.() ?? 'unknown', await deps.battery?.());
      const seq = h.haltSeq();
      const res = await api.heartbeat(body);
      h.setOnline(true);
      beatFails = 0;
      if (seq === h.haltSeq())
        dispatch({
          type: 'halt',
          halt: heartbeatHalt(res, h.state().halt),
        });
      if (res.configEpoch !== h.state().config?.configEpoch) await h.loadConfig();
    } catch (error) {
      beatFails = struggling(error) ? beatFails + 1 : 0;
      deps.report?.('kiosk.heartbeat_failed', error);
      h.lapsed(error);
      if (unreachable(error)) h.setOnline(false);
    }
    const wait = backoff(T.HEARTBEAT, beatFails, 4 * T.HEARTBEAT);
    if (!h.stopped()) beat = clock.setTimeout(() => void heartbeat(), wait);
    beatTrigger.end();
  }

  async function pollOnce() {
    try {
      const snap = await api.live(cursor);
      cursor = snap.cursor ?? cursor;
      h.setOnline(true);
      pollFails = 0;
      for (const ev of snap.events) {
        if (ev.kind === 'handoff_opened') dispatch({ type: 'opened', id: ev.id });
        else if (ev.kind === 'paused') dispatch({ type: 'halt', halt: 'paused' });
        else if (ev.kind === 'resumed') dispatch({ type: 'halt', halt: null });
        else if (ev.kind === 'config_changed') await h.loadConfig();
      }
      const sc = h.state().screen;
      if (sc.s === 'help' && sc.requestId)
        dispatch({ type: 'helpView', epoch: h.state().epoch, view: await api.help(sc.requestId) });
    } catch (error) {
      pollFails = struggling(error) ? pollFails + 1 : 0;
      deps.report?.('kiosk.poll_failed', error);
      h.lapsed(error);
      if (unreachable(error)) h.setOnline(false);
    }
    if (!h.stopped())
      poll = clock.setTimeout(() => void pollOnce(), backoff(T.POLL, pollFails, 12 * T.POLL));
  }

  return {
    /** Starts the heartbeat now and the first poll after one poll interval. */
    start() {
      void heartbeat();
      poll = clock.setTimeout(() => void pollOnce(), T.POLL);
    },
    check: () => beatTrigger.check(),
    clear() {
      for (const t of [beat, poll]) if (t !== null) clock.clearTimeout(t);
    },
  };
}
