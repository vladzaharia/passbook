import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import {
  cacheEvict,
  cacheGet,
  cachePut,
  GUARD_CACHE_MAX,
  GUARD_CACHE_TTL_MS,
  guardCacheSize,
  resetGuardCache,
} from './guard-cache.ts';
import { code, createGuardHarness, get } from './guard-test-fixtures.ts';
import type { GuardReads } from './repo-guard.ts';

const reads = {} as GuardReads;

describe('guard cache: TTL and LRU on the injected clock', () => {
  beforeEach(resetGuardCache);

  it('an entry lives until its 30 s TTL, then misses', () => {
    cachePut('a', reads, 1000);
    expect(cacheGet('a', 1000 + GUARD_CACHE_TTL_MS - 1)).toBeDefined();
    expect(cacheGet('a', 1000 + GUARD_CACHE_TTL_MS)).toBeUndefined();
    expect(guardCacheSize()).toBe(0);
  });

  it('a read does not extend the TTL', () => {
    cachePut('a', reads, 0);
    cacheGet('a', GUARD_CACHE_TTL_MS - 1);
    expect(cacheGet('a', GUARD_CACHE_TTL_MS)).toBeUndefined();
  });

  it('holds 500 entries and drops the least recently used', () => {
    for (let i = 0; i < GUARD_CACHE_MAX; i++) cachePut(`k${i}`, reads, 0);
    expect(cacheGet('k0', 1)).toBeDefined();
    cachePut('extra', reads, 0);
    expect(guardCacheSize()).toBe(GUARD_CACHE_MAX);
    expect(cacheGet('k0', 1)).toBeDefined();
    expect(cacheGet('k1', 1)).toBeUndefined();
    expect(cacheGet('extra', 1)).toBeDefined();
  });

  it('evict removes an entry', () => {
    cachePut('a', reads, 0);
    cacheEvict('a');
    expect(cacheGet('a', 1)).toBeUndefined();
  });
});

describe('guard cache: a warm entry refuses exactly as a cold read', () => {
  const harness = createGuardHarness();
  beforeEach(async () => {
    resetGuardCache();
    await harness.build();
  });

  const refusal = async (
    env: object,
    app: Parameters<typeof get>[0],
    headers: Record<string, string>,
  ) => {
    const res = await get(app, env, '/ping', headers);
    return { status: res.status, code: res.status === 200 ? 'OK' : await code(res) };
  };

  const cases: [
    string,
    (db: D1Database, id: string, now: number, org: string) => Promise<unknown>,
  ][] = [
    [
      'revoked',
      (db, id, now) => run(db, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [now, id]),
    ],
    [
      'expired',
      (db, id, now) => run(db, 'UPDATE scanners SET expires_at = ? WHERE id = ?', [now - 1, id]),
    ],
    [
      'org suspended',
      (db, _id, _now, org) => run(db, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [org]),
    ],
  ];

  for (const [name, mutate] of cases)
    it(`${name} after a warm request refuses like a miss`, async () => {
      const { app, env } = await harness.build();
      const s = await makeScanner(harness.f, { orgId: harness.orgId });
      expect((await refusal(env, app, s.headers)).status).toBe(200);
      expect((await refusal(env, app, s.headers)).status).toBe(200);
      await mutate(env.DB, s.id, harness.clock.now(), harness.orgId);
      const warm = await refusal(env, app, s.headers);
      resetGuardCache();
      const cold = await refusal(env, app, s.headers);
      expect(warm.status).not.toBe(200);
      expect(warm).toEqual(cold);
    });

  it('a rotated token misses', async () => {
    const { app, env } = await harness.build();
    const s = await makeScanner(harness.f, { orgId: harness.orgId });
    expect((await refusal(env, app, s.headers)).status).toBe(200);
    const other = { authorization: `Bearer wls_${s.id.slice(0, 8)}_${'B'.repeat(43)}` };
    expect((await refusal(env, app, other)).code).toBe('SCANNER_UNAUTHENTICATED');
  });
});
