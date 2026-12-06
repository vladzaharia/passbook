import { expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/factories.ts';
import { all, run } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { practicePrintCodes } from './practice-kit.ts';
import { headers, liveSession, NOW, staffMember, sync } from './practice-test-fixtures.ts';
import {
  kit,
  request,
  setupPairingAuthorityFixture,
  templateId,
} from './repo-pairing-authority-split-test-fixtures.ts';

setupPairingAuthorityFixture();

it('reads print codes for its own org and Test passes only', async () => {
  const sessionId = await liveSession();
  const staffId = await staffMember('Noa');
  await sync(await headers(), sessionId, staffId);
  const other = await makeOrg(kit.fx);
  await expect(practicePrintCodes(kit.ctx, other.id, sessionId, staffId)).rejects.toThrow(
    NotFoundError,
  );
  // A refactor that dropped `mode='test'` would hand out this pass's code.
  const livePass = await kit.scanPass(templateId, {}, { mode: 'live' });
  await run(
    kit.env.DB,
    "UPDATE scan_practice_passes SET archived_at=? WHERE live_session_id=? AND persona_id='p3'",
    [NOW, sessionId],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scan_practice_passes (pass_id,org_id,live_session_id,persona_id,staff_id,template_id,slot,created_at)
     VALUES (?,?,?,'p3',NULL,?,0,?)`,
    [livePass.id, kit.org.id, sessionId, templateId, NOW],
  );
  const codes = await practicePrintCodes(kit.ctx, kit.org.id, sessionId, staffId);
  expect(codes.length).toBeGreaterThan(0);
  expect(codes.map((c) => c.passId)).not.toContain(livePass.id);
  expect(codes.map((c) => c.scanCode)).not.toContain(livePass.scanCode);
});

it('no practice-kit route sends a scan code', async () => {
  const h = await headers();
  const sessionId = await liveSession();
  const staffId = (await kit.staff('door')).id;
  const { body } = await sync(h, sessionId, staffId);
  const device = await kit.scanner({ mode: 'test', staffId, settings: { staffSignIn: true } });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [body.testSessionId, device.id],
  );
  await run(
    kit.env.DB,
    `UPDATE scanning_sessions SET settings=json_set(settings,'$.staffSignIn',json('true')) WHERE id=?`,
    [body.testSessionId],
  );
  const responses = [
    await kit.post(device.headers, '/practice-kit/sync', {}),
    await kit.post(device.headers, '/practice-kit/reset', { chapter: 'ins_outs' }),
    await request('POST', '/scan-practice/kits', h, { sessionId }),
    await request('GET', `/scan-practice/kits/${sessionId}`, h),
    await request('POST', `/scan-practice/kits/${sessionId}/staff/${staffId}/reset`, h, {
      chapter: 'ins_outs',
    }),
  ];
  // Every code the kit ever held, resets included.
  const codes = (
    await all<{ scan_code: string }>(
      kit.env.DB,
      `SELECT p.scan_code FROM passes p JOIN scan_practice_passes pp ON pp.pass_id=p.id
       WHERE pp.live_session_id=? AND p.scan_code IS NOT NULL`,
      [sessionId],
    )
  ).map((r) => r.scan_code);
  expect(codes.length).toBeGreaterThan(0);
  for (const res of responses) {
    const text = JSON.stringify(await res.json());
    expect(res.status, text).toBe(200);
    expect(text).not.toMatch(/"scanCode"/);
    for (const code of codes) expect(text).not.toContain(code);
  }
});
