import type { QueueRow } from '../offline/queue-store.ts';
import type { KeyValue } from '../offline/wipe.ts';

const KEY = 'qkey';
const PREFIX = 's1:';
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const unb64 = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * Seals the scan code of each queued read at rest with a non-extractable key kept beside it in
 * `meta`. A wipe of `meta` makes the rows unreadable; a sealed row that does not open is dropped; a row never sealed (staff's) passes through; a row the scanner sealed under its own key is skipped and kept.
 */
export function sealQueue(
  rows: KeyValue<QueueRow>,
  keys: KeyValue<CryptoKey>,
  subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle,
  report?: (code: string, error: unknown) => void,
): KeyValue<QueueRow> {
  if (!subtle) return rows;
  let creating: Promise<CryptoKey> | null = null;
  const create = async (): Promise<CryptoKey> => {
    const have = await keys.get(KEY);
    if (have) return have;
    const made = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await keys.set(KEY, made);
    return (await keys.get(KEY)) ?? made;
  };
  // Concurrent first uses share one creation, so no row is sealed under a key that is then replaced.
  const key = async (): Promise<CryptoKey> => {
    const have = await keys.get(KEY);
    if (have) return have;
    creating ??= create().finally(() => {
      creating = null;
    });
    return creating;
  };
  const seal = async (row: QueueRow): Promise<QueueRow> => {
    const k = await key();
    const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const ct = new Uint8Array(
      await subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(row.code)),
    );
    return { ...row, code: `${PREFIX}${b64(iv)}.${b64(ct)}` };
  };
  const open = async (row: QueueRow): Promise<QueueRow | null> => {
    // No code: a scanner-sealed row (`sealed`) is a real read the kiosk cannot open, so it stays for the
    // scanner; a row with neither is unusable and goes.
    if (typeof row.code !== 'string') {
      if (!('sealed' in row && row.sealed)) await rows.remove(row.key);
      return null;
    }
    // A row the staff scanner queued in the shared store was never sealed: it goes up as it is.
    if (!row.code.startsWith(PREFIX)) return row;
    const [iv, ct] = row.code.slice(PREFIX.length).split('.');
    if (!iv || !ct) {
      report?.('kiosk.queue_row_malformed', null);
      await rows.remove(row.key);
      return null;
    }
    const k = await key();
    try {
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, k, unb64(ct));
      return { ...row, code: new TextDecoder().decode(plain) };
    } catch {
      // A row sealed under a key that is gone cannot be read: drop it, as a wipe would.
      report?.('kiosk.queue_row_unreadable', null);
      await rows.remove(row.key);
      return null;
    }
  };
  return {
    set: async (k, v) => rows.set(k, await seal(v)),
    setMany: async (e) =>
      rows.setMany(await Promise.all(e.map(async ([k, v]) => [k, await seal(v)] as const))),
    remove: (k) => rows.remove(k),
    get: async (k) => {
      const r = await rows.get(k);
      return r ? ((await open(r)) ?? undefined) : undefined;
    },
    all: async () => {
      const out: QueueRow[] = [];
      for (const r of await rows.all()) {
        const o = await open(r);
        if (o) out.push(o);
      }
      return out;
    },
    clear: () => rows.clear(),
  };
}
