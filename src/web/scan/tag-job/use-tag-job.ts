import { useCallback, useEffect, useRef, useState } from 'react';
import type { connectDeviceSocket } from '../enroll/device-socket.ts';
import { deviceSocketUrl } from '../enroll/device-socket.ts';
import type { FailInfo } from '../machine/ports.ts';
import type { TagJobApi } from './api.ts';
import { type BridgeView, startCapsReporter } from './caps.ts';
import { createTagJobRunner, type Perform, type RunnerState, type TagJobRunner } from './runner.ts';

export interface UseTagJobOptions {
  /** Held in a ref: a new object does not restart the runner. */
  api: TagJobApi;
  /** The device is paired with a role that can take jobs (a Scanner or Operator, not a screen or kiosk). */
  enabled: boolean;
  /** The scan loop is mid-scan or shows a card: a job waits for idle, or for the Console's take-over. */
  busy: boolean;
  /** Held in a ref, like `api`. */
  bridge: BridgeView;
  /** The shared hub socket's `connect` (`useHub`): the device never holds a socket of its own for this. */
  connect: typeof connectDeviceSocket;
  /** The shared hub socket is open; false starts the 5 s poll. */
  socketUp: boolean;
  toFail(error: unknown): FailInfo;
  /** The tag operation (NX10c'). Absent: every job fails as not available. */
  perform?: Perform;
  /** A finished job was closed: refetch the scan session once. */
  onClosed?: () => void;
}

export interface TagJobHandle {
  state: RunnerState;
  /** Cancels the job from the device. */
  cancel(): void;
  /** Another go on the same tag; allowed while `state.canRetry`. */
  tryAgain(): void;
  /** Spares: another tag after a failed one; allowed while `state.canNext`. */
  nextTag(): void;
  /** Closes a finished card. */
  dismiss(): void;
}

const IDLE: RunnerState = {
  phase: 'idle',
  job: null,
  waitedLong: false,
  code: null,
  reason: null,
  canRetry: false,
  canNext: false,
  ending: false,
  endedBy: null,
  fail: null,
};

/** Wires the runner to the device socket, the API, the page's visibility and the capability report. */
export function useTagJob(o: UseTagJobOptions): TagJobHandle {
  const [state, setState] = useState<RunnerState>(IDLE);
  const runner = useRef<TagJobRunner | null>(null);
  const closed = useRef(o.onClosed);
  closed.current = o.onClosed;
  const perform = useRef(o.perform);
  perform.current = o.perform;
  const busy = useRef(o.busy);
  busy.current = o.busy;
  const fail = useRef(o.toFail);
  fail.current = o.toFail;
  const api = useRef(o.api);
  api.current = o.api;
  const bridge = useRef(o.bridge);
  bridge.current = o.bridge;
  const { enabled, connect } = o;

  useEffect(() => {
    if (!enabled) return;
    const apiNow = new Proxy({} as TagJobApi, {
      get: (_, key) => api.current[key as keyof TagJobApi],
    });
    const r = createTagJobRunner({
      api: apiNow,
      toFail: (e) => fail.current(e),
      perform: (job, ctx) =>
        perform.current ? perform.current(job, ctx) : Promise.resolve({ type: 'unavailable' }),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      id: () => crypto.randomUUID(),
      now: () => Date.now(),
    });
    runner.current = r;
    const off = r.subscribe(setState);
    r.setBusy(busy.current);
    r.setSocket(false);
    const socket = connect({
      url: deviceSocketUrl(location),
      onOpen: () => r.setSocket(true),
      onNudge: (n) => {
        if (n.kind === 'tagJob' || n.kind === 'tagJobCancelled') r.nudge(n);
      },
    });
    const onVisible = () => {
      if (!document.hidden) r.restore();
    };
    const onOnline = () => r.restore();
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const stopCaps = startCapsReporter({
      view: {
        features: () => bridge.current.features(),
        native: () => bridge.current.native(),
        readers: () => bridge.current.readers(),
        webNfc: () => bridge.current.webNfc(),
        subscribe: (cb) => bridge.current.subscribe(cb),
      },
      put: (body, call) => apiNow.putTagDeviceCaps(body, call),
    });
    return () => {
      runner.current = null;
      off();
      r.dispose();
      socket.close();
      stopCaps();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      setState(IDLE);
    };
  }, [enabled, connect]);

  useEffect(() => {
    runner.current?.setBusy(o.busy);
  }, [o.busy]);
  // An open arrives through `connect`; only the hub going away is read from here.
  useEffect(() => {
    if (!o.socketUp) runner.current?.setSocket(false);
  }, [o.socketUp]);

  const dismiss = useCallback(() => {
    runner.current?.dismiss();
    closed.current?.();
  }, []);
  return {
    state,
    cancel: useCallback(() => runner.current?.cancel(), []),
    tryAgain: useCallback(() => runner.current?.tryAgain(), []),
    nextTag: useCallback(() => runner.current?.nextTag(), []),
    dismiss,
  };
}
