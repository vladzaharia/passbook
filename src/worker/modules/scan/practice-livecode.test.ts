import { describe, expect, it } from 'vitest';
import {
  LIVECODE_CASES,
  LIVECODE_PERSONA_IDS,
} from '../../../shared/staff-training/livecode-cases.ts';
import { all, first, run } from '../../platform/db.ts';
import { headers, liveSession, sync } from './practice-test-fixtures.ts';
import { kit, setupPairingAuthorityFixture } from './repo-pairing-authority-split-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

setupPairingAuthorityFixture();

const body = (input: unknown) => ({ idempotencyKey: key(), input, clientTs: kit.clock.now() });

async function setup() {
  const live = await liveSession();
  const { status, body: kitBody } = await sync(await headers(), live);
  expect([status, kitBody]).toMatchObject([200, {}]);
  const device = await kit.scanner({ mode: 'test' });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [kitBody.testSessionId, device.id],
  );
  const codes = new Map<string, { id: string; code: string }>();
  for (const persona of LIVECODE_PERSONA_IDS) {
    const row = await first<{ id: string; scan_code: string }>(
      kit.env.DB,
      `SELECT p.id, p.scan_code FROM passes p JOIN scan_practice_passes sp ON sp.pass_id=p.id
       WHERE sp.live_session_id=? AND sp.persona_id=?`,
      [live, persona],
    );
    codes.set(persona, { id: row?.id ?? '', code: row?.scan_code ?? '' });
  }
  return { device, codes };
}

const counts = async () => ({
  misses: await all<{ key: string; count: number }>(
    kit.env.DB,
    "SELECT key, count FROM counters WHERE key LIKE 'scan:miss:%' ORDER BY key",
  ),
  scans: (await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) n FROM scans'))?.n,
});

describe('LiveCode practice personas on the Test mirror', () => {
  for (const c of LIVECODE_CASES.filter((x) => x.reason)) {
    it(`${c.persona} resolves and acts as ${c.reason}, with no scan row or miss`, async () => {
      const { device, codes } = await setup();
      const pass = codes.get(c.persona);
      const input = { code: pass?.code ?? '', method: 'camera' };
      const before = await counts();
      for (const [path, extra] of [
        ['/resolve', {}],
        ['/actions', { actionId: 'auto' }],
      ] as const) {
        const res = await kit.post(device.headers, path, { ...body(input), ...extra });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ kind: 'refused', reason: c.reason, code: c.code });
      }
      const byId = await kit.post(device.headers, '/resolve', {
        ...body({ passId: pass?.id, method: 'manual' }),
      });
      expect(await byId.json()).toMatchObject({ kind: 'refused', reason: c.reason });
      expect(await counts()).toEqual(before);
    });
  }

  it('lc_verified admits through the door and carries the verified fact', async () => {
    const { device, codes } = await setup();
    const pass = codes.get('lc_verified');
    const res = await kit.post(device.headers, '/resolve', {
      ...body(codeOf({ scanCode: pass?.code ?? '' } as never)),
    });
    expect(await res.json()).toMatchObject({ kind: 'ready', liveCode: 'verified' });
    const act = await kit.post(device.headers, '/actions', {
      ...body(codeOf({ scanCode: pass?.code ?? '' } as never)),
      actionId: 'auto',
    });
    expect(await act.json()).toMatchObject({ kind: 'ok', liveCode: 'verified' });
  });

  it('never forces on a Live scanner: the door answers as for any Test pass', async () => {
    const { codes } = await setup();
    const liveDevice = await kit.scanner({ mode: 'live' });
    for (const c of LIVECODE_CASES) {
      const res = await kit.post(
        liveDevice.headers,
        '/resolve',
        body({ code: codes.get(c.persona)?.code ?? '', method: 'camera' }),
      );
      const outcome = (await res.json()) as { reason?: string; liveCode?: string };
      expect(outcome.liveCode ?? null).toBeNull();
      if (c.reason) expect(outcome.reason).not.toBe(c.reason);
    }
  });
});
