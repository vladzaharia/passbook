import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { offlineModeOf } from '../../../shared/scan-offline.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { ScanStore } from '../machine/store.ts';
import { createOfflineController, type OfflineController } from '../offline/controller.ts';
import { credentialCache, type ReaderScope } from '../offline/credential-cache.ts';
import { credentialReader } from '../offline/credential-reader.ts';
import { createQueueStore, type StoredRow } from '../offline/queue-store.ts';
import {
  createRosterStore,
  type QuadPointer,
  type RosterEntry,
  type RosterMeta,
} from '../offline/roster.ts';
import type { Sealer } from '../offline/seal.ts';
import { registerShell } from '../offline/sw-shell.ts';
import { registerSync } from '../offline/sync-gate.ts';
import { unitRuntime } from '../offline/unit-runtime.ts';
import { unitStorage } from '../offline/unit-storage.ts';
import type { KeyValue, LocalStores } from '../offline/wipe.ts';

/** The roster's scope on the device: the scanning session and its config revision. */
export const offlineScopeOf = (s: ScanSession): string =>
  `${s.workspace?.session?.id ?? s.scanner?.id ?? ''}:${s.counts.configRev}`;

/** Offline check-in for a paired door whose session asks for it; null for Stop and for an admin. */
export function connectOffline(a: {
  scanner: ScanSession['scanner'];
  api: ScanApi;
  stores: LocalStores;
  db?: IDBDatabase | null;
  clock: ClockPort;
  store: ScanStore;
  /** The seal for queued codes; null refuses to queue. */
  sealer: Sealer | null;
  /** The session as it is now: its id and config revision key the roster. */
  session: () => ScanSession;
}): OfflineController | null {
  const { scanner, store } = a;
  const exclusive = scanner?.mode === 'test' && a.session().event?.unitAdmission === true;
  const mode = exclusive ? 'list' : scanner ? offlineModeOf(scanner.settings) : 'stop';
  if (!scanner || mode === 'stop') return null;
  const scope = (): ReaderScope | null => {
    const current = a.session();
    const device = current.scanner;
    if (
      !device ||
      device.id !== scanner.id ||
      current.state !== 'ready' ||
      current.pausedBy ||
      device.mode !== 'test' ||
      !isStaffDeviceRole(device.deviceRole) ||
      offlineModeOf(device.settings) !== 'list'
    )
      return null;
    return {
      orgId: device.orgId,
      scannerId: device.id,
      scopeKey: offlineScopeOf(current),
      sessionId: current.workspace?.session?.id ?? null,
    };
  };
  const queue = createQueueStore(a.stores.queue as KeyValue<StoredRow>, a.sealer);
  const units =
    exclusive && a.db && a.stores.journal
      ? unitRuntime({
          scope: () => {
            const current = a.session();
            const authority = current.unitAuthority;
            const state = store.getSnapshot().state;
            if (
              !authority ||
              current.scanner?.id !== scanner.id ||
              current.scanner.mode !== 'test' ||
              current.staff?.role !== 'manager' ||
              current.state !== 'ready' ||
              current.pausedBy ||
              current.event?.id !== authority.scopeId ||
              current.workspace?.session?.id !== authority.sessionId ||
              current.staff.id !== authority.staffId ||
              state.posture !== 'door' ||
              (state.armed && state.armed.actionId !== 'check_in')
            )
              return null;
            return authority;
          },
          storage: unitStorage(a.db),
          journal: a.stores.journal,
          clock: () => a.clock.now(),
          queue,
          reserve: a.api.reserveUnit,
        })
      : undefined;
  const cache =
    !exclusive && a.stores.journal && scanner.mode === 'test' && mode === 'list'
      ? credentialCache(a.stores.meta, scope, () => a.clock.now(), a.stores.journal.prune)
      : undefined;
  const controller = createOfflineController({
    ...(cache && a.stores.journal
      ? { credentials: credentialReader(cache, a.stores.journal, scope, () => a.clock.now()) }
      : {}),
    mode,
    scannerId: scanner.id,
    ...(exclusive ? { exclusive: true } : {}),
    ...(units ? { units } : {}),
    api: a.api,
    queue,
    roster: createRosterStore(
      a.stores.roster as KeyValue<RosterEntry | QuadPointer>,
      a.stores.meta as KeyValue<RosterMeta>,
      a.stores.meta as KeyValue<CryptoKey>,
      cache,
    ),
    meta: a.stores.meta as KeyValue<number>,
    clock: a.clock,
    online: () => navigator.onLine,
    scope: () => offlineScopeOf(a.session()),
    timeZone: () => a.session().scanner?.timeZone ?? DEFAULT_TIME_ZONE,
    staffId: () => a.session().staff?.id ?? null,
    counts: () => store.getSnapshot().state.counts,
    emit: {
      outcome: (key, outcome) => store.dispatch({ type: 'offline', key, outcome }),
      queue: (q) => store.dispatch({ type: 'queue', ...q }),
      status: (s) => store.dispatch({ type: 'offline.status', ...s }),
      identify: (key, look) => store.dispatch({ type: 'identify.looked', key, look }),
    },
  });
  registerSync(() => controller.syncNow());
  void controller.start();
  void registerShell();
  return controller;
}
