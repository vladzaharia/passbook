import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { createScannerStore } from './auth-store.ts';
import {
  call,
  claim,
  code,
  kit,
  makeHelpSession,
  raise,
  raised,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';

const fake = fakeAuth('https://wallet.test');

beforeAll(async () => {
  await setupActionFixture();
  fake.bindSessions(kit.env.DB, kit.clock);
  fake.bindApiKeys(kit.env, kit.clock);
});

const setApprovals = (orgId: string, value: string) =>
  run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, 'scanning.approvals', ?, 1)`,
    [orgId, value],
  );

const NOT_INCLUDED = 'FEATURE_NOT_INCLUDED';

async function adminResolve(id: string, mode: 'live' | 'test') {
  const app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  const res = await app.request(
    `https://wallet.test/api/v1/scan-help/${id}/resolve`,
    {
      method: 'POST',
      headers: {
        ...fake.admin(),
        'content-type': 'application/json',
        ...(mode === 'test' ? { 'x-mode': 'test' } : {}),
      },
      body: JSON.stringify({ outcome: 'handled' }),
    },
    kit.env,
  );
  return res;
}

describe('the approvals gate covers help requests', () => {
  it('Live without the add-on stops raise, claim, release, resolve and admin resolve', async () => {
    const s = await makeHelpSession();
    const answerer = await s.device('scan');
    await s.bind(answerer, 'manager');
    const open = await raised(s.first.headers);
    const held = await raised(s.first.headers);
    const claimed = await (async () => {
      const res = await claim(answerer.headers, held.id, held.version);
      return (await res.json()) as { version: number };
    })();
    await setApprovals(kit.org.id, '0');
    try {
      expect(await code(await raise(s.first.headers))).toBe(NOT_INCLUDED);
      expect(await code(await claim(answerer.headers, open.id, open.version))).toBe(NOT_INCLUDED);
      expect(await code(await call(answerer.headers, held.id, 'release'))).toBe(NOT_INCLUDED);
      expect(await code(await resolve(answerer.headers, held.id, 'handled', claimed.version))).toBe(
        NOT_INCLUDED,
      );
      expect(await code(await adminResolve(open.id, 'live'))).toBe(NOT_INCLUDED);
    } finally {
      await setApprovals(kit.org.id, '1');
    }
  });

  it('Live with the add-on lets help through, admin resolve included', async () => {
    const s = await makeHelpSession();
    const answerer = await s.device('scan');
    await s.bind(answerer, 'manager');
    const r = await raised(s.first.headers);
    const taken = await claim(answerer.headers, r.id, r.version);
    expect(taken.status).toBe(200);
    expect((await adminResolve(r.id, 'live')).status).toBe(200);
  });

  it('Test mode is waived for help', async () => {
    const s = await makeHelpSession({ mode: 'test' });
    const answerer = await s.device('scan');
    await s.bind(answerer, 'manager');
    await setApprovals(kit.org.id, '0');
    try {
      const r = await raised(s.first.headers);
      expect((await claim(answerer.headers, r.id, r.version)).status).toBe(200);
      expect((await call(answerer.headers, r.id, 'release')).status).toBe(200);
      expect(await code(await adminResolve(r.id, 'test'))).not.toBe(NOT_INCLUDED);
    } finally {
      await setApprovals(kit.org.id, '1');
    }
  });
});
