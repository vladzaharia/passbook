import type { KeyValue } from '../offline/wipe.ts';

interface Wrapped<T> {
  ns: string;
  key: string;
  v: T;
}

const isOurs = <T>(row: unknown, ns: string): row is Wrapped<T> =>
  typeof row === 'object' && row !== null && (row as Wrapped<T>).ns === ns;

/**
 * A namespaced view of the scanner's persistent `meta` store, so practice rows live beside the
 * roll-call and roster rows without adding a store, and `all` and `clear` touch only their own.
 */
export function namespacedKeyValue<T>(base: KeyValue, ns: string): KeyValue<T> {
  const k = (key: string) => `practice:${ns}:${key}`;
  const mine = async () => (await base.all()).filter((r): r is Wrapped<T> => isOurs<T>(r, ns));
  return {
    set: (key, v) => base.set(k(key), { ns, key, v }),
    setMany: (entries) =>
      base.setMany(entries.map(([key, v]) => [k(key), { ns, key, v }] as const)),
    remove: (key) => base.remove(k(key)),
    get: async (key) => {
      const row = await base.get(k(key));
      return isOurs<T>(row, ns) ? row.v : undefined;
    },
    all: async () => (await mine()).map((r) => r.v),
    clear: async () => {
      for (const r of await mine()) await base.remove(k(r.key));
    },
  };
}
