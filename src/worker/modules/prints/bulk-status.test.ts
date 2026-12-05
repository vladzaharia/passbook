import { describe, expect, it } from 'vitest';
import { readOwnBulk } from './bulk-status.ts';
import { bulkKey } from './pdf-store.ts';

const record = {
  state: 'ready',
  count: 1,
  skipped: [],
  lossy: false,
  at: 1000,
  userId: 'key:a',
  mode: 'live',
  passIds: [],
};

const bucket = (): R2Bucket =>
  ({
    get: async (key: string) => (key === bulkKey('o1', 'j1') ? { json: async () => record } : null),
  }) as unknown as R2Bucket;

describe('readOwnBulk', () => {
  it('serves the creator, refuses another principal, and lets seeAll read any job of the org', async () => {
    const mine = { orgId: 'o1', userId: 'key:a', mode: 'live' as const };
    expect(await readOwnBulk(bucket(), mine, 'j1', 2000)).not.toBeNull();
    const other = { ...mine, userId: 'key:b' };
    expect(await readOwnBulk(bucket(), other, 'j1', 2000)).toBeNull();
    expect(await readOwnBulk(bucket(), { ...other, seeAll: true }, 'j1', 2000)).not.toBeNull();
    expect(
      await readOwnBulk(bucket(), { ...other, seeAll: true, mode: 'test' }, 'j1', 2000),
    ).toBeNull();
  });
});
