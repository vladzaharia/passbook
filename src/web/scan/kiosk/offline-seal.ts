import type { QueueRow } from '../offline/queue-store.ts';
import type { KeyValue } from '../offline/wipe.ts';

const KEY = 'qkey';
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const unb64 = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * Seals the scan code of each queued read at rest with a non-extractable key kept beside it in
 * `meta`. A wipe of `meta` makes the rows unreadable; a row that does not open is dropped.
 */
export function sealQueue(
  rows: KeyValue<QueueRow>,
  keys: KeyValue<CryptoKey>,
  subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle,
): KeyValue<QueueRow> {
  if (!subtle) return rows;
  const key = async (): Promise<CryptoKey> => {
    const have = await keys.get(KEY);
    if (have) return have;
    const made = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await keys.set(KEY, made);
    return made;
  };
  const seal = async (row: QueueRow): Promise<QueueRow> => {
    const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const ct = new Uint8Array(
      await subtle.encrypt(
        { name: 'AES-GCM', iv },
        await key(),
        new TextEncoder().encode(row.code),
      ),
    );
    return { ...row, code: `${b64(iv)}.${b64(ct)}` };
  };
  const open = async (row: QueueRow): Promise<QueueRow | null> => {
    const [iv, ct] = row.code.split('.');
    if (!iv || !ct) return null;
    try {
      const plain = await subtle.decrypt(
        { name: 'AES-GCM', iv: unb64(iv) },
        await key(),
        unb64(ct),
      );
      return { ...row, code: new TextDecoder().decode(plain) };
    } catch {
      // A row sealed under a key that is gone cannot be read: drop it, as a wipe would.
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
