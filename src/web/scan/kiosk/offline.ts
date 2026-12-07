import type { KioskConfig, KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import { isSetupUrl } from '../input/setup-url.ts';
import { localOutcome } from '../machine/outcome.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { createOfflineController, type OfflineController } from '../offline/controller.ts';
import { type QueueRow, type QueueStore, tailOf } from '../offline/queue-store.ts';
import { createRosterStore } from '../offline/roster.ts';
import type { KeyValue } from '../offline/wipe.ts';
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

const SCOPE = 'scanner';
// The keys the list and the conflict counter keep in `meta` (offline/roster.ts, offline/controller.ts).
const ROSTER_META = 'roster';
const CONFLICTS = 'conflicts';

/** The kiosk's queue over its persistent store, whose `sealQueue` seals the code at rest. */
const kioskQueue = (kv: KeyValue<QueueRow>): QueueStore => ({
  async add({ code, ...row }) {
    if (isSetupUrl(code)) return;
    await kv.set(row.key, { ...row, code });
  },
  remove: (key) => kv.remove(key),
  all: async () =>
    (await kv.all())
      .sort((a, b) => a.clientTs - b.clientTs)
      .map((r) => ({ ...r, tail: tailOf(r.code ?? '') })),
});

export type KioskOfflineController = OfflineController & {
  /**
   * Clears the queue, the list and their state: unpair, revoke. `keepQueue` (staff exit) leaves the sealed
   * rows and the device scope for the next session's sync; `reconcile` still wipes them for another scanner.
   */
  wipe(opts?: { keepQueue?: boolean }): Promise<void>;
  /** Wipes what another scanner left; call before `start`. */
  reconcile(): Promise<void>;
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
  /** A queued read dropped with no screen to tell. Classified by `code`; carries no guest data. */
  report?(code: string, error: unknown): void;
  /** Whether a fresh list is on the device. */
  onList(fresh: boolean): void;
}): KioskOfflineController {
  const cfg = () => d.config();
  const stores = d.stores ?? createMemoryKioskStores();
  const base = createOfflineController({
    mode: 'list',
    scannerId: d.scannerId,
    api: {
      roster: (cursor, since) => d.api.roster(cursor, since),
      async batch(body) {
        type Plain = (typeof body.items)[number] & { code: string };
        const wire = (i: Plain) => ({
          idempotencyKey: i.idempotencyKey,
          code: i.code,
          method: METHOD[i.method],
          clientTs: i.clientTs,
        });
        // Only a read that matched the list carries the list's stamp; the server takes check-ins and nothing else.
        // A kiosk never seals a read, and its endpoint takes plain codes only.
        const plain = body.items.filter((i): i is Plain => i.code !== undefined);
        const items: { idempotencyKey: string; outcome: ReturnType<typeof localOutcome> }[] = [];
        // A read with no code cannot be sent or checked: answering it drops it from the queue.
        for (const i of body.items.filter((r) => r.code === undefined)) {
          d.report?.('kiosk.queue_codeless_dropped', null);
          items.push({
            idempotencyKey: i.idempotencyKey,
            outcome: localOutcome('refused', 'not_listed', null),
          });
        }
        const keep = plain.filter((i) => i.door === 'listed');
        const rest = plain.filter((i) => i.door !== 'listed');
        // A read staff answered by hand still goes up, with no stamp: the server records it refused.
        // The scanner's own endpoint is not open to a kiosk, so this is the only way it is kept.
        if (rest.length > 0) {
          const res = await d.api.batch({ items: rest.map(wire) });
          for (const i of res.items.filter((r) => r.synced))
            items.push({
              idempotencyKey: i.idempotencyKey,
              outcome: localOutcome('refused', 'not_listed', null),
            });
        }
        if (keep.length > 0) {
          const res = await d.api.batch({
            items: keep.map(wire),
            ...(body.roster ? { roster: body.roster } : {}),
          });
          for (const i of res.items.filter((r) => r.synced))
            items.push({
              idempotencyKey: i.idempotencyKey,
              outcome: localOutcome('queued', 'saved_offline', null),
            });
        }
        // The controller takes the client-only kinds `queued` and `refused` here, as the staff batch does.
        return { items } as never;
      },
    },
    queue: kioskQueue(stores.queue),
    roster: createRosterStore(stores.roster, stores.meta),
    meta: stores.counter,
    clock: d.clock,
    online: d.online,
    scope: () => `kiosk:${d.scannerId}:${cfg()?.configEpoch ?? 0}`,
    timeZone: () => cfg()?.timeZone ?? 'America/Los_Angeles',
    counts: () => null,
    emit: {
      outcome: (key, outcome) => d.onView(key, viewOfOutcome(outcome)),
      queue: () => undefined,
      status: (st) => d.onList(st.listAt !== null),
    },
  });
  const wipe = async (opts?: { keepQueue?: boolean }) => {
    if (opts?.keepQueue === true) {
      // `meta`, the counter and the scope share one store with the key that opens the queue: clear only the list's own keys.
      await Promise.all([
        stores.roster.clear(),
        stores.meta.remove(ROSTER_META),
        stores.counter.remove(CONFLICTS),
      ]);
      return;
    }
    await Promise.all([
      stores.queue.clear(),
      stores.roster.clear(),
      stores.meta.clear(),
      stores.counter.clear(),
      stores.scope.clear(),
    ]);
  };
  return Object.assign(base, {
    wipe,
    /** Before the first sync: what another scanner left on this device goes. */
    async reconcile() {
      const was = await stores.scope.get(SCOPE);
      if (was !== undefined && was !== d.scannerId) await wipe();
      await stores.scope.set(SCOPE, d.scannerId);
    },
  });
}
