/**
 * Reads made with no connection, waiting for `POST /batch`. A row is how the door decided and when,
 * never a name or a card, and the code only sealed to the server (D13-04). It stays until the server
 * answers that key.
 */
import type { UnitClose, UnitReceipt } from '../../../shared/contracts/scan-unit-allocation.ts';
import { isSetupUrl } from '../input/setup-url.ts';
import type { Sealed, Sealer } from './seal.ts';
import { createMemoryKeyValue, type KeyValue } from './wipe.ts';

/** A read to queue. The code is sealed on the way in and never stored. */
export interface QueueRow {
  /** The idempotency key the read was made under. */
  key: string;
  scannerId: string;
  code: string;
  method: 'camera' | 'wedge' | 'nfc' | 'manual';
  clientTs: number;
  /** `listed` was on the roster, `unverified` was staff's word or a rosterless Basic read, `refused` was turned away. */
  door: 'listed' | 'unverified' | 'refused';
  /** The staff signed in when the read was made; absent for a row queued before this was kept. */
  staffId?: string;
  /** The read was a "Check in now" from a Look up record. */
  origin?: 'identify';
}

/** What is kept: the sealed code and its last four characters, or `code` for a memory-only queue. */
export interface QueuedTag {
  recordId: string;
  sealed: string;
  entryHash: string;
  generation: number;
  sequence: number;
  stamp: { asOf: number; validUntil: number; sig: string };
}
export type StoredRow = Omit<QueueRow, 'code'> & {
  tail: string;
  sealed?: Sealed;
  code?: string;
  tag?: QueuedTag;
  unit?: UnitReceipt | UnitClose;
};

export interface QueueStore {
  add(row: QueueRow): Promise<void>;
  remove(key: string): Promise<void>;
  blockTag?(row: StoredRow): Promise<void>;
  /** Oldest first. */
  all(): Promise<StoredRow[]>;
}

/** Offline is on and the session carries no seal key: nothing is queued. */
export class QueueRefusedError extends Error {
  constructor() {
    super('No seal key for the offline queue');
  }
}

/** Only a long code gives up its last four characters: for a short one they are most of it. */
export const tailOf = (code: string) =>
  code.trim().length >= 12 ? code.trim().slice(-4).toUpperCase() : '';

/** `all` newest-last by read time, as both stores return it. */
const byTime = (rows: StoredRow[]) =>
  rows.sort((a, b) => a.clientTs - b.clientTs || (a.tag?.sequence ?? 0) - (b.tag?.sequence ?? 0));

/**
 * The queue on disk. `sealer` null refuses every add. A row with a plaintext `code` (from a build that
 * stored one) is deleted when read, never sent.
 */
export function createQueueStore(kv: KeyValue<StoredRow>, sealer: Sealer | null): QueueStore {
  return {
    async add({ code, ...row }) {
      if (isSetupUrl(code)) return;
      if (!sealer) throw new QueueRefusedError();
      // Any seal failure refuses the read the same way: the door says it needs a connection.
      const sealed = await sealer.seal(code, `${row.scannerId}|${row.key}`).catch(() => {
        throw new QueueRefusedError();
      });
      await kv.set(row.key, { ...row, tail: tailOf(code), sealed });
    },
    remove: (key) => kv.remove(key),
    ...(kv.blockTag ? { blockTag: kv.blockTag } : {}),
    async all() {
      const rows = await kv.all();
      const plain = rows.filter((r) => r.code !== undefined);
      await Promise.all(
        plain.map((r) =>
          kv.remove(r.key).catch(() => {
            // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
            console.error('scan.offline_plain_row_remove_failed');
          }),
        ),
      );
      return byTime(rows.filter((r) => r.code === undefined));
    },
  };
}

/** A queue that never reaches disk (the kiosk): it owns its map and keeps the code as read. */
export function createMemoryQueueStore(
  kv: KeyValue<StoredRow> = createMemoryKeyValue<StoredRow>(),
): QueueStore {
  return {
    async add({ code, ...row }) {
      if (isSetupUrl(code)) return;
      await kv.set(row.key, { ...row, tail: tailOf(code), code });
    },
    remove: (key) => kv.remove(key),
    all: async () => byTime(await kv.all()),
  };
}

/** What the pending badge counts: saved check-ins. A refusal that syncs is a record, not a scan to wait for. */
export function pendingOf(rows: readonly StoredRow[]): {
  pending: number;
  oldestAt: number | null;
} {
  const waiting = rows.filter((r) => r.door !== 'refused');
  return { pending: waiting.length, oldestAt: waiting[0]?.clientTs ?? null };
}
