import type { KioskConfig, KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import { localOutcome } from '../machine/outcome.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { createOfflineController, type OfflineController } from '../offline/controller.ts';
import { createQueueStore, type QueueRow } from '../offline/queue-store.ts';
import { createRosterStore } from '../offline/roster.ts';
import type { KioskApi } from './api.ts';
import { createMemoryKioskStores, type KioskOfflineStores } from './offline-store.ts';
import type { KioskInputMethod } from './types.ts';

/** A pass scan with no connection works from the list only when the kiosk checks people in and takes passes. */
export const rosterQualifies = (config: KioskConfig | null): boolean =>
  config !== null && config.direction === 'in' && config.entries.pass;

/** The generic greeting: an offline answer never names anyone. */
const CHECKED_IN: KioskView = { screen: 'welcome' };
const SEE_DESK: KioskView = { screen: 'see_desk' };

/** `queued` (listed, saved) and `already_done` (listed, already in) are the only offline yeses. */
export function viewOfOutcome(o: ScanOutcome): KioskView {
  const yes = o.kind === 'queued' || (o.kind === 'heads_up' && o.reason === 'already_done');
  return yes ? CHECKED_IN : SEE_DESK;
}

const METHOD: Record<QueueRow['method'], KioskInputMethod> = {
  camera: 'camera',
  wedge: 'hid',
  nfc: 'nfc',
  manual: 'camera',
};

/**
 * The staff offline controller on the kiosk's endpoints. The list and the queue hold hashes, state and
 * codes (never a name); `stores` keeps them across a reload, and defaults to memory.
 */
export function createKioskOffline(d: {
  api: KioskApi;
  clock: ClockPort;
  scannerId: string;
  stores?: KioskOfflineStores;
  online(): boolean;
  config(): KioskConfig | null;
  onView(key: string, view: KioskView): void;
  /** Whether a fresh list is on the device. */
  onList(fresh: boolean): void;
}): OfflineController {
  const cfg = () => d.config();
  const stores = d.stores ?? createMemoryKioskStores();
  return createOfflineController({
    mode: 'list',
    scannerId: d.scannerId,
    api: {
      roster: (cursor, since) => d.api.roster(cursor, since),
      async batch(body) {
        // Only a read that matched the list goes up; the server takes check-ins and nothing else.
        const keep = body.items.filter((i) => i.door === 'listed');
        const refused = body.items.filter((i) => i.door !== 'listed');
        const answered = refused.map((i) => ({
          idempotencyKey: i.idempotencyKey,
          outcome: localOutcome('refused', 'not_listed', null),
        }));
        // The controller takes the client-only kinds `queued` and `refused` here, as the staff batch does.
        if (keep.length === 0) return { items: answered } as never;
        const res = await d.api.batch({
          items: keep.map((i) => ({
            idempotencyKey: i.idempotencyKey,
            code: i.code,
            method: METHOD[i.method],
            clientTs: i.clientTs,
          })),
          ...(body.roster ? { roster: body.roster } : {}),
        });
        const sent = res.items
          .filter((i) => i.synced)
          .map((i) => ({
            idempotencyKey: i.idempotencyKey,
            outcome: localOutcome('queued', 'saved_offline', null),
          }));
        return { items: [...answered, ...sent] } as never;
      },
    },
    queue: createQueueStore(stores.queue),
    roster: createRosterStore(stores.roster, stores.meta),
    meta: stores.counter,
    clock: d.clock,
    online: d.online,
    scope: () => `kiosk:${cfg()?.configEpoch ?? 0}`,
    timeZone: () => cfg()?.timeZone ?? 'America/Los_Angeles',
    counts: () => null,
    emit: {
      outcome: (key, outcome) => d.onView(key, viewOfOutcome(outcome)),
      queue: () => undefined,
      status: (st) => d.onList(st.listAt !== null),
    },
  });
}
