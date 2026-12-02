import { beforeAll, describe, expect, it } from 'vitest';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { GRANT_DENIED } from './act-fast-denial.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { RACE_SCAN_CLAIM } from './race-tags.ts';
import { codeOf, key, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let tpl: string;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Fast denial', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
  });
});

type Pass = Awaited<ReturnType<ScanKit['scanPass']>>;
const body = (p: Pass, idempotencyKey = key(), scope = false) => ({
  ...(scope ? { scope: { orgId: kit.org.id, timeZone: 'UTC' } } : {}),
  input: codeOf(p),
  clientTs: kit.clock.now(),
  idempotencyKey,
  actionId: 'check_in',
});

/** Run `change` once, just before the claim batch, and post the action. */
async function postWhile(
  change: () => Promise<unknown>,
  headers: Record<string, string>,
  p: Pass,
  idempotencyKey = key(),
  scope = false,
) {
  const { result, fired } = await beforeBatch(
    kit.env,
    RACE_SCAN_CLAIM,
    async () => void (await change()),
    () => kit.post(headers, '/actions', body(p, idempotencyKey, scope)),
  );
  expect(fired).toBe(true);
  return result;
}

describe('the fast path claim grant refused', () => {
  it('L2: a missing settings result frees the claim, so the next scan is not in progress', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    const p = await kit.scanPass(tpl);
    const real = kit.env.DB;
    const sqlOf = new WeakMap<object, string>();
    let dropped = false;
    const db = new Proxy(real, {
      get(target, prop) {
        if (prop === 'prepare')
          return (sql: string) => {
            const prepared = target.prepare(sql);
            return new Proxy(prepared, {
              get(st, member) {
                if (member === 'bind')
                  return (...v: unknown[]) => {
                    const bound = st.bind(...v);
                    sqlOf.set(bound, sql);
                    return bound;
                  };
                const value = Reflect.get(st, member, st);
                return typeof value === 'function' ? value.bind(st) : value;
              },
            });
          };
        if (prop === 'batch')
          return async (statements: D1PreparedStatement[]) => {
            const results = await target.batch(statements);
            if (dropped || !statements.some((st) => sqlOf.get(st)?.includes(RACE_SCAN_CLAIM)))
              return results;
            dropped = true;
            const at = statements.findIndex((st) =>
              sqlOf.get(st)?.includes('FROM settings WHERE scope'),
            );
            const copy = [...results];
            delete copy[at];
            return copy;
          };
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    clearSettingsCache(real);
    Object.assign(kit.env, { DB: db });
    let first200: Response;
    try {
      first200 = await kit.post(s.headers, '/actions', body(p));
    } finally {
      Object.assign(kit.env, { DB: real });
    }
    expect(dropped).toBe(true);
    expect(first200.status).toBe(200);
    const retry = await kit.post(s.headers, '/actions', body(p));
    expect(retry.status).toBe(200);
    expect(((await retry.json()) as ScanOutcome).kind).toBe('ok');
  });

  it('L3: a staff idle expiry before the claim answers as main did, not the grant 409', async () => {
    const s = await kit.scanner({ templateIds: [tpl], settings: { staffSignIn: true } });
    const person = await kit.staff('door', 'Dana');
    expect(
      (await kit.post(s.headers, '/staff', { staffId: person.id, pin: person.pin })).status,
    ).toBe(200);
    const p = await kit.scanPass(tpl);
    const res = await postWhile(
      () => run(kit.env.DB, 'UPDATE scanners SET staff_seen_at = 0 WHERE id = ?', [s.id]),
      s.headers,
      p,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as ScanOutcome).kind).not.toBe('ok');
  });

  it('L4: a sandbox-only denial takes the reading path, which names the cause', () => {
    expect(GRANT_DENIED.has('SANDBOX_TEST_ONLY')).toBe(true);
  });
});
