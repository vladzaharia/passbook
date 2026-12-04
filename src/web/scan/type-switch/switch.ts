import type { ReactElement } from 'react';
import { z } from 'zod';
import type { AppliedType } from '../../../shared/contracts/scan-device-type.ts';
import { ScanBatchResultSchema, type ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanDeviceCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { type DeviceType, isDeviceType } from '../../../shared/scan-roles.ts';
import { CONSOLE_MIN_HEIGHT, CONSOLE_MIN_WIDTH } from '../../../shared/scan-surfaces.ts';
import { ScanApiError } from '../api/errors.ts';
import type { ScanRequest } from '../api/scan-api-support.ts';
import { deviceCapabilities } from '../boot/use-device-report.ts';
import { createQueueStore, type QueueRow } from '../offline/queue-store.ts';
import { syncQueue } from '../offline/sync.ts';
import { syncBeforeOnline } from '../offline/sync-gate.ts';
import type { KeyValue } from '../offline/wipe.ts';
import { openLocalStores } from '../platform/local-stores.ts';
import { getNativeCapabilities } from '../platform/native-capabilities.ts';
import { PENDING_KEY } from './pending.ts';
import { watch } from './state.ts';
import { deskSlate, holdSlate, unknownSlate } from './unknown-slate.tsx';
import { PUBLIC_TYPES, wipeForType } from './wipe-type.ts';

/** The answer is read leniently: a newer server may name a type this build does not know. */
const ReadSchema = z.object({ type: z.string(), configEpoch: z.number().int().min(0) });

/** The target of the last reload, so a type that still differs after it never reloads again. */
export const RELOADED_KEY = 'passbook.scan.switched';
/** The last config epoch the server was told about; kept across a closed tab. */
const EPOCH_KEY = 'passbook.scan.appliedEpoch';
const DRAIN_MS = 5000;
const DESK_MS = 3000;
const RESULT_WAIT_MS = 15_000;
const RELOAD_GUARD_MS = 60_000;
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 60_000;

export interface TypeSwitchDeps {
  api: { request: ScanRequest };
  reload?(): void;
  /** A 401 with a revoke reason: the session read decides what to show. */
  revoked(): void | Promise<void>;
  wipe?: (target: string) => Promise<void>;
  drain?: () => Promise<void>;
  capabilities?: () => ScanDeviceCapabilities;
  size?: () => { width: number; height: number };
  store?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** Survives a closed tab: where the last reported epoch lives. */
  kept?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Uploads the offline queue; true when nothing is left. */
  flushQueue?: () => Promise<boolean>;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
  /** A newer server named a type this build does not know: show the update slate. */
  onUnknown?: (slate: ReactElement | null) => void;
}
export const believedType = (): string | undefined => watch.type;
export function believe(type: string | undefined): void {
  if (watch.frozen) return;
  watch.type = type;
  watch.headers = type ? { 'x-scan-type': type } : undefined;
}
export function bindTypeCheck(fn: (res?: Response) => void): () => void {
  watch.check = fn;
  return () => {
    if (watch.check === fn) watch.check = undefined;
  };
}
export type TypeSwitch = ReturnType<typeof createTypeSwitch>;

const defaultWipe = async (target: string) => {
  const { stores } = await openLocalStores(() => undefined);
  await wipeForType(target, stores);
};
/** Lets queued reads go up first; a stuck queue never holds the switch longer than DRAIN_MS. */
const defaultDrain = () =>
  Promise.race([
    syncBeforeOnline().catch(() => undefined),
    new Promise<void>((done) => setTimeout(done, DRAIN_MS)),
  ]);

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function createTypeSwitch(deps: TypeSwitchDeps) {
  const store = deps.store ?? sessionStorage;
  const kept = deps.kept ?? localStorage;
  const wait = deps.wait ?? pause;
  const now = deps.now ?? Date.now;
  const size = deps.size ?? (() => ({ width: innerWidth, height: innerHeight }));
  let busy = false;
  let fails = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let reportedUnknown = false;
  let rerun = false;

  /** Sends what is queued through `/batch`; the server answers a read it refuses, which is done. */
  async function defaultFlush(): Promise<boolean> {
    const { stores } = await openLocalStores(() => undefined);
    const queue = createQueueStore(stores.queue as KeyValue<QueueRow>);
    try {
      await syncQueue(
        { batch: (body) => deps.api.request('POST', '/batch', ScanBatchResultSchema, body) },
        queue,
        null,
      );
    } catch {
      return false;
    }
    return (await queue.all()).length === 0;
  }

  const retry = () => {
    if (stopped) return;
    clearTimeout(timer);
    fails += 1;
    timer = setTimeout(() => void check(), Math.min(RETRY_BASE_MS * 2 ** fails, RETRY_MAX_MS));
  };

  /** Every apply is reported, Customer screen and Kiosk too: `typeStatus` leaves Pending. */
  async function send(applied: AppliedType): Promise<boolean> {
    try {
      const capabilities = deps.capabilities?.() ?? deviceCapabilities(getNativeCapabilities());
      await deps.api.request('POST', '/device', null, { capabilities, applied });
      return true;
    } catch {
      return false;
    }
  }

  async function flushPending(): Promise<void> {
    const raw = store.getItem(PENDING_KEY);
    if (!raw) return;
    try {
      if (await send(JSON.parse(raw) as AppliedType)) store.removeItem(PENDING_KEY);
    } catch {
      store.removeItem(PENDING_KEY);
    }
  }

  function appliedFor(type: DeviceType, configEpoch: number): AppliedType {
    const { width, height } = size();
    // Narrow is not a failure: the device decides live and shows Scanner.
    if (type === 'operator' && (width < CONSOLE_MIN_WIDTH || height < CONSOLE_MIN_HEIGHT))
      return { type, configEpoch, ok: true, fallback: 'scanner', reason: 'operator-too-small' };
    return { type, configEpoch, ok: true };
  }

  /** A kiosk result finishes its hold; a visitor mid-entry sees the desk slate for a moment. */
  async function settleKiosk(): Promise<void> {
    if (believedType() !== 'kiosk') return;
    for (let at = 0; watch.busy?.() === 'result' && at < RESULT_WAIT_MS; at += 250) await wait(250);
    if (watch.busy?.() === 'input') {
      deps.onUnknown?.(deskSlate);
      await wait(DESK_MS);
    }
  }

  /** A device switched while closed or offline boots into the new type: tell the server once per epoch. */
  async function reportEpoch(type: DeviceType, configEpoch: number): Promise<void> {
    if (configEpoch <= Number(kept.getItem(EPOCH_KEY) ?? -1)) return;
    if (await send(appliedFor(type, configEpoch))) kept.setItem(EPOCH_KEY, String(configEpoch));
  }

  async function apply(type: DeviceType, configEpoch: number): Promise<void> {
    const last = store.getItem(RELOADED_KEY)?.split('@');
    if (last?.[0] === type && now() - Number(last[1]) < RELOAD_GUARD_MS) {
      // Already reloaded into this type and it still differs: wait and read again, never reload again.
      retry();
      return;
    }
    await settleKiosk();
    if (PUBLIC_TYPES.includes(type) && !(await (deps.flushQueue ?? defaultFlush)())) {
      // An unattended screen keeps no unsent read: nothing is wiped or reloaded until the queue has an answer.
      deps.onUnknown?.(holdSlate);
      retry();
      return;
    }
    watch.frozen = true;
    try {
      await (deps.drain ?? defaultDrain)();
      await (deps.wipe ?? defaultWipe)(type);
    } catch {
      watch.frozen = false;
      await send({ type, configEpoch, ok: false, reason: 'error' });
      retry();
      return;
    }
    const applied = appliedFor(type, configEpoch);
    store.setItem(PENDING_KEY, JSON.stringify(applied));
    if (await send(applied)) {
      store.removeItem(PENDING_KEY);
      kept.setItem(EPOCH_KEY, String(configEpoch));
    }
    store.setItem(RELOADED_KEY, `${type}@${now()}`);
    (deps.reload ?? (() => location.reload()))();
  }

  async function once(): Promise<void> {
    let read: z.infer<typeof ReadSchema>;
    try {
      read = await deps.api.request('GET', '/device/type', ReadSchema);
    } catch (error) {
      if (error instanceof ScanApiError && error.status === 401) {
        // Only a stated reason sends the device back to pairing; any other failure keeps the lock.
        if (error.reason === 'unpaired' || error.reason === 'removed') await deps.revoked();
        return;
      }
      retry();
      return;
    }
    await flushPending();
    if (!isDeviceType(read.type)) {
      deps.onUnknown?.(unknownSlate);
      if (!reportedUnknown) {
        reportedUnknown = true;
        const held = believedType();
        await send({
          type: isDeviceType(held) ? held : 'scanner',
          configEpoch: read.configEpoch,
          ok: false,
          reason: 'unknown-type',
        });
      }
      fails = 4;
      retry();
      return;
    }
    deps.onUnknown?.(null);
    reportedUnknown = false;
    const held = believedType();
    if (held === undefined || held === read.type) {
      fails = 0;
      if (held === undefined) believe(read.type);
      else store.removeItem(RELOADED_KEY);
      await reportEpoch(read.type, read.configEpoch);
      return;
    }
    await apply(read.type, read.configEpoch);
  }

  async function check(): Promise<void> {
    if (stopped) return;
    if (busy) {
      rerun = true;
      return;
    }
    busy = true;
    try {
      await once();
    } finally {
      busy = false;
    }
    if (rerun) {
      rerun = false;
      await check();
    }
  }
  /** A 409 came back: only a `DEVICE_TYPE_CHANGED` body starts a read. */
  async function conflict(res?: Response): Promise<void> {
    const body = res ? await res.json().catch(() => null) : null;
    if (!res || body?.code === 'DEVICE_TYPE_CHANGED') await check();
  }
  /** The session names a type: the first one is believed, a different one or a failed read asks. */
  async function observe(type: string | undefined, failed: boolean): Promise<void> {
    const was = believedType();
    if (was === undefined && type) believe(type);
    if (was === undefined || was !== type || failed) await check();
  }
  const unbind = bindTypeCheck((res) => void conflict(res));
  return {
    check,
    conflict,
    observe,
    stop() {
      stopped = true;
      clearTimeout(timer);
      unbind();
    },
  };
}

/** The switch rides the lazy API chunk, so the initial bundle carries no second import for it. */
export function typeCalls(request: ScanRequest) {
  let made: TypeSwitch | undefined;
  return {
    /** One switch per client: later calls return it, whatever their deps. */
    typeSwitch: async (
      deps: Omit<TypeSwitchDeps, 'api'>,
      session: ScanSession | null,
      failed: boolean,
    ) => {
      // An admin principal has no device type: the server refuses it, so nothing is watched.
      if (!session || session.principal === 'admin') return;
      made ??= createTypeSwitch({ ...deps, api: { request } });
      return made.observe(session.scanner?.type, failed);
    },
  };
}
