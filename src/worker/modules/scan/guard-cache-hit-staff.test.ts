import { describe, expect, it } from 'vitest';
import type { GuardCacheEntry } from './guard-cache.ts';
import { revalidateHit } from './guard-cache-hit.ts';

/** A db that counts batches and answers none: enough to tell a read from no read. */
const counting = () => {
  const seen = { batches: 0 };
  const db = {
    prepare: () => ({ bind: () => ({}) }),
    batch: async () => {
      seen.batches++;
      return [{ results: [] }];
    },
  } as unknown as D1Database;
  return { db, seen };
};
const entry = (kind: string, staffSignIn: boolean | undefined) =>
  ({
    reads: {
      scanner: { id: 's', orgId: 'o', kind, staffStepLevel: 'high' },
      events: new Map(),
      scannerTemplates: [],
      eventTemplates: new Map(),
    },
    staffSignIn,
  }) as unknown as GuardCacheEntry;

describe('the grant path on a hit', () => {
  it('reads nothing only when staff sign-in is off or the device is a terminal', async () => {
    for (const e of [entry('terminal', true), entry('scanner', false)]) {
      const { db, seen } = counting();
      expect(await revalidateHit(db, 'h', e, { grant: true })).not.toBeNull();
      expect(seen.batches).toBe(0);
    }
  });

  it('reads the binding when a staff device holds a step-up', async () => {
    for (const e of [entry('scanner', true), entry('scanner', undefined)]) {
      const { db, seen } = counting();
      // The fake entry has no epochs, so the comparison after the read throws; the read is what counts.
      await revalidateHit(db, 'h', e, { grant: true }).catch(() => null);
      expect(seen.batches).toBe(1);
    }
  });
});
