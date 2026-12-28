import { describe, expect, it } from 'vitest';
import {
  PresentationIntentSchema,
  PresentationReceiptSchema,
} from '../../../shared/contracts/scan-credentials.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { scannerActor, withRole } from '../scan/actor.ts';
import { consumePresentation, readPresentation } from '../scan/presentation-proof.ts';
import { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { getScanner } from '../scan/repo-device.ts';
import { readScannerScope } from '../scan/repo-scope.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';
import { bindScanningSession } from '../scan/scanning-workspace.ts';
import { boundStaff } from '../scan/staff-binding.ts';
import { hashBadgePin } from '../scan/staff-pin-hash.ts';
import { key, proofedScanActor } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { kioskPresentationChecks, readKioskPresentation } from './profile-presentations.ts';

async function setup() {
  const f = await protectedTap();
  const { kit, ctx, db, tpl, operation } = f;
  const kiosk = await pairKiosk(
    kit,
    tpl,
    { direction: 'in' },
    {
      mode: 'test',
      settings: { staffSignIn: true },
    },
  );
  const post = (suffix: string, input: object) =>
    kit.post(kiosk.headers, `/kiosk/staff/profile-presentations${suffix}`, input);
  await run(
    db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT ?,session_id,org_id,mode,'phone','phone','{}' FROM scanning_devices WHERE scanner_id=?`,
    [kiosk.id, f.scanner.id],
  );
  const staff = await kit.staff('manager');
  const badge = await kit.scanPass(tpl, {}, { mode: 'test', holderEmail: 'staff@example.com' });
  const pin = '482913';
  const version = macKeyVersion(kit.env);
  const now = ctx.clock.now();
  for (const [name, value] of [
    ['scan.badges.enabled', true],
    ['scan.levels.signIn', 'low'],
  ])
    await run(
      db,
      `INSERT INTO settings(scope,key,value,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value`,
      [`org:${kit.org.id}`, name, JSON.stringify(value), now],
    );
  await run(
    db,
    `INSERT INTO scan_staff_badges(id,org_id,staff_id,pass_id,mode,created_at)
    VALUES(?,?,?,?,'test',?)`,
    [ctx.ids.id(), kit.org.id, staff.id, badge.id, now],
  );
  await run(
    db,
    `UPDATE scan_staff SET badge_pin_hash=?,badge_pin_set_at=?,badge_pin_mac_version=? WHERE id=?`,
    [await hashBadgePin(kit.env, staff.id, pin, version), now, version, staff.id],
  );
  const signIn = async () => {
    const asked = await kit.post(kiosk.headers, '/staff/badge', {
      read: { code: badge.scanCode, method: 'camera' },
    });
    expect(asked.status, await asked.clone().text()).toBe(401);
    const { challenge } = await asked.json<{ challenge: string }>();
    const signed = await kit.post(kiosk.headers, '/staff/badge/pin', { challenge, pin });
    expect(signed.status, await signed.clone().text()).toBe(200);
  };
  const intent = async () => {
    const response = await post('/intent', operation);
    expect(response.status, await response.clone().text()).toBe(200);
    return PresentationIntentSchema.parse(await response.json());
  };
  const reserve = async () => {
    const response = await post('', { intent: await intent(), evidence: f.evidence });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    return PresentationReceiptSchema.parse(await response.json());
  };
  const actor = async () => {
    const row = await getScanner(db, kiosk.id);
    if (!row) throw new Error('Missing kiosk');
    const scope = await readScannerScope(db, row, row.staffId);
    const actor = scannerActor(ctx, row, row.mode, 'cookie', scope);
    const staff = await boundStaff(ctx, row, scope.staff);
    withRole(actor, staff);
    await bindScanningSession(ctx, actor);
    withRole(actor, staff);
    return proofedScanActor(ctx, actor);
  };
  return { ...f, kiosk, staff, post, signIn, reserve, actor };
}

describe('private Lobby presentations', () => {
  it('requires a current manager and never accepts the guest, a remote desk or a substituted action', async () => {
    const f = await setup();
    for (const suffix of ['/intent', '', '/status', '/cancel'])
      expect((await f.post(suffix, f.operation)).status).toBe(403);
    expect(
      (
        await f.kit.post(
          f.scanner.headers,
          '/kiosk/staff/profile-presentations/intent',
          f.operation,
        )
      ).status,
    ).toBe(403);
    await f.signIn();
    expect((await f.post('/intent', { ...f.operation, actionId: 'auto' })).status).toBe(409);
    const altered = await f.post('/intent', { ...f.operation, actionId: 'wrong' });
    expect(altered.status).toBe(200);
    expect((await f.post('', { intent: await altered.json(), evidence: f.evidence })).status).toBe(
      409,
    );
    expect((await f.post('', { intent: f.intent, evidence: f.evidence })).status).toBe(409);
    expect(await f.counter()).toEqual({ ctr: 1 });
    f.ctx.env.PROFILE_VIEWS_ENABLED = '0';
    expect((await f.post('/intent', f.operation)).status).toBe(409);
    expect(await f.counter()).toEqual({ ctr: 1 });
  });

  it('recovers the opaque reference after one read and consumes only with a matching case grant', async () => {
    const f = await setup();
    await f.signIn();
    const receipt = await f.reserve();
    const status = () => f.post('/status', { idempotencyKey: f.operation.idempotencyKey });
    expect(await (await status()).json()).toEqual(receipt);
    expect(await f.counter()).toEqual({ ctr: 2 });
    const other = await f.status();
    expect(other.ok).toBe(false);
    expect(await other.text()).not.toContain(receipt.presentation);
    const a = await f.actor();
    const proof = await readKioskPresentation(f.ctx, a, receipt.presentation);
    expect(proof).toMatchObject({
      passId: f.pass.id,
      scannerId: f.kiosk.id,
      operationKey: f.operation.idempotencyKey,
      actionId: f.operation.actionId,
      expiresAt: f.ctx.clock.now() + 60_000,
    });
    await expect(readPresentation(f.ctx, a, receipt.presentation)).rejects.toMatchObject({
      status: 403,
    });
    const now = f.ctx.clock.now();
    const grant = scanWriteGrant(f.ctx, a, {
      purpose: 'org_mode.scan.profile_desk_open',
      target: proof.passId,
      now,
      checks: kioskPresentationChecks(a, proof, now),
      tables: ['scan_presentations'],
    });
    consumePresentation(grant, proof, now);
    await grant.commit();
    expect(await (await status()).json()).toMatchObject({ state: 'used' });
    await expect(readKioskPresentation(f.ctx, a, receipt.presentation)).rejects.toMatchObject({
      status: 409,
    });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM scans WHERE pass_id=?', [f.pass.id]),
    ).toEqual({ n: 0 });
  });

  it('burns a cancelled reservation and denies recovery after the original badge window', async () => {
    const f = await setup();
    await f.signIn();
    const receipt = await f.reserve();
    const actor = await f.actor();
    const proof = await readKioskPresentation(f.ctx, actor, receipt.presentation);
    const now = f.ctx.clock.now();
    const grant = scanWriteGrant(f.ctx, actor, {
      purpose: 'org_mode.scan.profile_desk_open',
      target: proof.passId,
      now,
      checks: kioskPresentationChecks(actor, proof, now),
      tables: ['scan_presentations'],
    });
    consumePresentation(grant, proof, now);
    await run(f.db, 'UPDATE scanners SET paused_at=? WHERE id=?', [now, f.kiosk.id]);
    await expect(grant.commit()).rejects.toThrow();
    await run(f.db, 'UPDATE scanners SET paused_at=NULL WHERE id=?', [f.kiosk.id]);
    f.ctx.env.PROFILE_VIEWS_ENABLED = '0';
    await expect(readKioskPresentation(f.ctx, actor, receipt.presentation)).rejects.toMatchObject({
      status: 409,
    });
    const cancel = await f.post('/cancel', { presentation: receipt.presentation });
    f.ctx.env.PROFILE_VIEWS_ENABLED = '1';
    expect(await cancel.json()).toMatchObject({ state: 'cancelled' });
    const intent = await f.post('/intent', { ...f.operation, idempotencyKey: key() });
    expect((await f.post('', { intent: await intent.json(), evidence: f.evidence })).ok).toBe(
      false,
    );
    expect(await f.counter()).toEqual({ ctr: 2 });
    f.kit.clock.advance(60_000);
    expect((await f.post('/status', { idempotencyKey: f.operation.idempotencyKey })).ok).toBe(
      false,
    );
  });
});
