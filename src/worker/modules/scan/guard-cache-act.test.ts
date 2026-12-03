import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { countD1, makeScanStaff } from '../../../../test/helpers/index.ts';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { run } from '../../platform/db.ts';
import { createScannerStore } from './auth-store.ts';
import { afterBatch } from './batch-interceptor-test-support.ts';
import { resetGuardCache } from './guard-cache.ts';
import { codeOf, key, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let tpl: string;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guard cache', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
  });
});
beforeEach(resetGuardCache);

type Pass = Awaited<ReturnType<ScanKit['scanPass']>>;
const body = (p: Pass) => ({
  input: codeOf(p),
  clientTs: kit.clock.now(),
  idempotencyKey: key(),
  actionId: 'check_in',
});
const problem = async (res: Response) => ({
  status: res.status,
  code:
    res.status === 200 ? 'OK' : (((await res.clone().json()) as { code?: string }).code ?? null),
});
const bumpConfig = (id: string) => (db: D1Database) =>
  run(
    db,
    `UPDATE scanners SET settings = json_set(settings,'$.lookup',json('false')), updated_at = updated_at + 1
     WHERE id = ?`,
    [id],
  );
const TOKEN_READ = 'FROM scanners WHERE token_prefix';
const guardReads = (trips: string[][]) =>
  trips.filter((t) => t.some((s) => s.includes(TOKEN_READ))).length;

describe('guard cache: TTL on the injected clock', () => {
  it('a warm check-in skips the guard read until 30 s pass', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    const trips = async () => {
      const p = await kit.scanPass(tpl);
      const counted = countD1(kit.env.DB);
      const original = kit.env.DB;
      Object.assign(kit.env, { DB: counted.db });
      try {
        await (await kit.post(s.headers, '/actions', body(p))).text();
      } finally {
        Object.assign(kit.env, { DB: original });
      }
      return counted.count();
    };
    await trips();
    resetGuardCache();
    const cold = await trips();
    const warm = await trips();
    expect(warm).toBeLessThan(cold);
    kit.clock.advance(29_999);
    expect(await trips()).toBe(warm);
    kit.clock.advance(1);
    expect(await trips()).toBe(cold);
  });
});

describe('guard cache: a stale entry retries once, never twice', () => {
  it('a config change after a warm entry re-reads the guard once and the check-in succeeds', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    expect((await kit.post(s.headers, '/actions', body(await kit.scanPass(tpl)))).status).toBe(200);
    await bumpConfig(s.id)(kit.env.DB);
    const counted = countD1(kit.env.DB);
    const original = kit.env.DB;
    Object.assign(kit.env, { DB: counted.db });
    try {
      const res = await kit.post(s.headers, '/actions', body(await kit.scanPass(tpl)));
      expect(((await res.json()) as ScanOutcome).kind).toBe('ok');
    } finally {
      Object.assign(kit.env, { DB: original });
    }
    expect(guardReads(counted.tripLog())).toBe(1);
  });

  it('a second change right after the re-read refuses 409 with one re-read and one fallback', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    expect((await kit.post(s.headers, '/actions', body(await kit.scanPass(tpl)))).status).toBe(200);
    await bumpConfig(s.id)(kit.env.DB);
    const p = await kit.scanPass(tpl);
    const counted = countD1(kit.env.DB);
    const original = kit.env.DB;
    Object.assign(kit.env, { DB: counted.db });
    let res: Response;
    try {
      ({ result: res } = await afterBatch(
        kit.env,
        TOKEN_READ,
        async (db) =>
          void (await run(
            db,
            `UPDATE scanners SET settings = json_set(settings,'$.lookup',json('true')), updated_at = updated_at + 1
             WHERE id = ?`,
            [s.id],
          )),
        () => kit.post(s.headers, '/actions', body(p)),
      ));
    } finally {
      Object.assign(kit.env, { DB: original });
    }
    expect(await problem(res)).toEqual({ status: 409, code: 'SCAN_CONFIG_CHANGED' });
    const log = counted.tripLog();
    expect(guardReads(log)).toBe(1);
    // Claims: the warm try (grant, then the reading path) and the retry's (grant, then the reading path).
    const claims = log.filter((t) => t.some((x) => x.includes('race:scan-claim'))).length;
    expect(claims).toBeLessThanOrEqual(2);
  });

  it('a diverged hit whose claim then denies runs the guard twice in all, never three times', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    expect((await kit.post(s.headers, '/actions', body(await kit.scanPass(tpl)))).status).toBe(200);
    // The hit diverges (config moved); the re-run is the request's one re-run.
    await bumpConfig(s.id)(kit.env.DB);
    const p = await kit.scanPass(tpl);
    const counted = countD1(kit.env.DB);
    const original = kit.env.DB;
    Object.assign(kit.env, { DB: counted.db });
    let res: Response;
    try {
      // The config moves again after the re-run read the guard, so the claim denies with a cache-caused code.
      ({ result: res } = await afterBatch(
        kit.env,
        TOKEN_READ,
        async (db) =>
          void (await run(
            db,
            `UPDATE scanners SET settings = json_set(settings,'$.lookup',json('true')), updated_at = updated_at + 1
             WHERE id = ?`,
            [s.id],
          )),
        () => kit.post(s.headers, '/actions', body(p)),
      ));
    } finally {
      Object.assign(kit.env, { DB: original });
    }
    expect(await problem(res)).toEqual({ status: 409, code: 'SCAN_CONFIG_CHANGED' });
    // One run served from the entry, one miss re-run: a third would read the token row again.
    expect(guardReads(counted.tripLog())).toBeLessThanOrEqual(1);
  });

  it('a re-run reads the scanner fresh and ignores an entry refilled after the eviction', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    const token = (s.headers.cookie ?? '').split('=')[1] ?? '';
    const store = createScannerStore(kit.env, kit.clock);
    const meta = { ipPrefix: null };
    expect(await store.resolve(token, 'cookie', meta)).not.toBeNull();
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      s.id,
    ]);
    // The refilled entry still passes: that is the cache a re-run must not trust.
    expect(await store.resolve(token, 'cookie', meta)).not.toBeNull();
    await expect(store.resolve(token, 'cookie', { ...meta, fresh: true })).rejects.toMatchObject({
      code: 'SCANNER_REVOKED',
    });
  });
});

let pins = 0;
describe('guard cache: a warm entry changes nothing the device is told', () => {
  type Mutate = (id: string, staffId: string) => Promise<() => Promise<unknown>>;
  const mutations: Record<string, Mutate> = {
    revoke: async (id) => {
      await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
        kit.clock.now(),
        id,
      ]);
      return async () => {};
    },
    'org suspend': async () => {
      await run(kit.env.DB, "UPDATE orgs SET status='suspended' WHERE id = ?", [kit.org.id]);
      return () => run(kit.env.DB, "UPDATE orgs SET status='active' WHERE id = ?", [kit.org.id]);
    },
    'staff disable': async (_id, staffId) => {
      await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
        kit.clock.now(),
        staffId,
      ]);
      return async () => {};
    },
  };
  const routes: Record<string, (h: Record<string, string>, p: Pass) => Promise<Response>> = {
    'check-in': (h, p) => kit.post(h, '/actions', body(p)),
    lookup: (h, p) => kit.post(h, '/lookup', { q: p.id }),
    resolve: (h, p) =>
      kit.post(h, '/resolve', {
        idempotencyKey: key(),
        input: codeOf(p),
        clientTs: kit.clock.now(),
      }),
    'recent scans': (h) => kit.get(h, '/scans'),
    history: (h, p) => kit.get(h, `/passes/${p.id}/history`),
    screens: (h) => kit.get(h, '/session'),
  };

  for (const [mName, mutate] of Object.entries(mutations))
    for (const [rName, call] of Object.entries(routes))
      it(`${mName} after a warm ${rName} request answers as a cold one`, async () => {
        const s = await kit.scanner({ templateIds: [tpl], settings: { staffSignIn: true } });
        const person = await makeScanStaff(kit.fx, {
          orgId: kit.org.id,
          role: 'door',
          pin: String(100000 + ++pins),
        });
        const bound = await kit.post(s.headers, '/staff', { staffId: person.id, pin: person.pin });
        expect(bound.status).toBe(200);
        const p = await kit.scanPass(tpl);
        expect(await problem(await call(s.headers, p))).toEqual({ status: 200, code: 'OK' });
        expect(await problem(await call(s.headers, p))).toEqual({ status: 200, code: 'OK' });
        const restore = await mutate(s.id, person.id);
        try {
          const warm = await problem(await call(s.headers, p));
          resetGuardCache();
          const cold = await problem(await call(s.headers, p));
          expect(warm).toEqual(cold);
          if (rName !== 'screens' || mName !== 'staff disable') expect(warm.status).not.toBe(200);
        } finally {
          await restore();
        }
      });
});
