import { describe, expect, it } from 'vitest';
import { LIVECODE_CASES } from '../../../shared/staff-training/livecode-cases.ts';
import { run } from '../../platform/db.ts';
import { body, counts, setup } from './practice-livecode-test-fixtures.ts';
import { kit, setupPairingAuthorityFixture } from './repo-pairing-authority-split-test-fixtures.ts';
import { codeOf } from './test-kit.ts';

setupPairingAuthorityFixture();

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

  it('never forces on a Live scanner: every code is test_pass', async () => {
    const { codes, live, testSessionId } = await setup();
    await run(
      kit.env.DB,
      'UPDATE scanning_sessions SET settings=(SELECT settings FROM scanning_sessions WHERE id=?) WHERE id=?',
      [testSessionId, live],
    );
    const liveDevice = await kit.scanner({ mode: 'live' });
    await run(
      kit.env.DB,
      `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
       VALUES (?,?,?,'live','phone','phone','{}')`,
      [liveDevice.id, live, kit.org.id],
    );
    for (const c of LIVECODE_CASES) {
      const res = await kit.post(
        liveDevice.headers,
        '/resolve',
        body({ code: codes.get(c.persona)?.code ?? '', method: 'camera' }),
      );
      const outcome = (await res.json()) as { reason?: string; liveCode?: string };
      expect(outcome.liveCode ?? null).toBeNull();
      expect(outcome).toMatchObject({ kind: 'refused', reason: 'test_pass' });
    }
  });
});
