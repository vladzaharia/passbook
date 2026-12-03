import { beforeAll, describe, expect, it } from 'vitest';
import { grant } from '../../platform/authority.ts';
import { all, first } from '../../platform/db.ts';
import { bk, fixture, opened, rowOf, setupOverrides } from './override-test-fixtures.ts';
import {
  OVERRIDE_TABLES,
  type OverrideSpend,
  overrideCheck,
  spendOverride,
} from './repo-override-grant.ts';

const REFUSAL = "This badge can't sign in here.";

beforeAll(setupOverrides);

/** Spends the override the way the action's batch will (BL6b wires the real one). */
async function spend(
  f: Awaited<ReturnType<typeof fixture>>,
  s: Partial<OverrideSpend> & { overrideId: string },
) {
  const row = await rowOf(s.overrideId);
  const device = await first<{ credential_epoch: number }>(
    bk.db,
    'SELECT credential_epoch FROM scanners WHERE id = ?',
    [f.device.id],
  );
  const full: OverrideSpend = {
    scannerId: f.device.id,
    requestHash: row?.request_hash ?? '',
    bindingHash: row?.binding_hash ?? '',
    requesterStaffId: row?.requester_staff_id ?? '',
    needs: (row?.needs ?? 'manager') as OverrideSpend['needs'],
    scanId: bk.kit.fx.ids.id(),
    ...s,
  };
  const now = bk.kit.clock.now();
  const g = grant(bk.kit.ctx, {
    purpose: 'org_mode.scan.override.confirm',
    principal: {
      kind: 'scanner',
      scannerId: f.device.id,
      credentialEpoch: device?.credential_epoch ?? 0,
    },
    checks: [overrideCheck(bk.kit.org.id, 'live', full, now)],
    codes: { staff: 'APPROVAL_GRANT_INVALID' },
    tables: [...OVERRIDE_TABLES],
  });
  spendOverride(g, full, now);
  return g.commit().then(
    () => 'ok' as const,
    (e: { code?: string }) => e.code ?? 'error',
  );
}

describe('override grant', () => {
  it('a Manager badge on the requester device grants; the requester binding, level and session do not move', async () => {
    const f = await fixture();
    const before = await all(bk.db, 'SELECT * FROM scanners WHERE id = ?', [f.device.id]);
    const staffBefore = await all(bk.db, 'SELECT * FROM scan_staff WHERE id = ?', [f.requester.id]);
    const o = await opened(f);
    const res = await f.confirm(o.challenge, await f.tap());
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ overrideId: o.challenge });
    expect((await rowOf(o.challenge))?.state).toBe('granted');
    expect(await all(bk.db, 'SELECT * FROM scanners WHERE id = ?', [f.device.id])).toEqual(before);
    expect(await all(bk.db, 'SELECT * FROM scan_staff WHERE id = ?', [f.requester.id])).toEqual(
      staffBefore,
    );
  });

  it('the action binds the grant: another action, request or device does not spend it', async () => {
    const f = await fixture();
    const o = await opened(f);
    await f.confirm(o.challenge, await f.tap());
    expect(await spend(f, { overrideId: o.challenge, bindingHash: 'x'.repeat(64) })).toBe(
      'APPROVAL_GRANT_INVALID',
    );
    expect(await spend(f, { overrideId: o.challenge, requestHash: 'y'.repeat(64) })).toBe(
      'APPROVAL_GRANT_INVALID',
    );
    expect(await spend(f, { overrideId: o.challenge, scannerId: 'other-device' })).toBe(
      'APPROVAL_GRANT_INVALID',
    );
    expect((await rowOf(o.challenge))?.state).toBe('granted');
  });

  it('a grant authorises one action: the second spend is refused', async () => {
    const f = await fixture();
    const o = await opened(f);
    await f.confirm(o.challenge, await f.tap());
    expect(await spend(f, { overrideId: o.challenge })).toBe('ok');
    expect((await rowOf(o.challenge))?.state).toBe('used');
    expect(await spend(f, { overrideId: o.challenge })).toBe('APPROVAL_GRANT_INVALID');
  });

  it('a read cannot grant a second override: the same Secure read is refused', async () => {
    const f = await fixture();
    const first1 = await opened(f);
    const read = await f.tap();
    expect((await f.confirm(first1.challenge, read)).status).toBe(200);
    const second = await opened(f);
    const replay = await f.confirm(second.challenge, read);
    expect(replay.status).toBe(403);
    expect(await replay.json()).toMatchObject({ code: 'BADGE_NOT_ACCEPTED', detail: REFUSAL });
    expect((await rowOf(second.challenge))?.state).toBe('open');
  });

  it('an override cannot be confirmed twice', async () => {
    const f = await fixture();
    const o = await opened(f);
    expect((await f.confirm(o.challenge, await f.tap())).status).toBe(200);
    const again = await f.confirm(o.challenge, await f.tap());
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ code: 'BADGE_CHALLENGE_INVALID' });
  });

  it('a challenge and a grant lapse', async () => {
    const f = await fixture();
    const stale = await opened(f);
    bk.kit.clock.advance(121_000);
    const late = await f.confirm(stale.challenge, await f.tap());
    expect(late.status).toBe(400);
    const g = await opened(f);
    await f.confirm(g.challenge, await f.tap());
    bk.kit.clock.advance(61_000);
    expect(await spend(f, { overrideId: g.challenge })).toBe('APPROVAL_GRANT_INVALID');
  });

  it('a badge that cannot approve, and a person who cannot, read the same', async () => {
    const f = await fixture('door');
    const o = await opened(f);
    const refused = await f.confirm(o.challenge, await f.tap());
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'BADGE_NOT_ACCEPTED', detail: REFUSAL });
    const unknown = await f.confirm(o.challenge, { code: 'no-such-code', method: 'camera' });
    expect(unknown.status).toBe(403);
    expect(await unknown.json()).toMatchObject({ code: 'BADGE_NOT_ACCEPTED', detail: REFUSAL });
  });
});
