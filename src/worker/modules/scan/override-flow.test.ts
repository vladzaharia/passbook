import { beforeAll, describe, expect, it } from 'vitest';
import { grant } from '../../platform/authority.ts';
import { all, first, run } from '../../platform/db.ts';
import { nextUid, type ResolveKit, resolveKit } from './badge-resolve-test-fixtures.ts';
import {
  OVERRIDE_TABLES,
  type OverrideSpend,
  overrideCheck,
  spendOverride,
} from './repo-override-grant.ts';
import { enrolledSunTag, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;
const REFUSAL = "This badge can't sign in here.";

let bk: ResolveKit;
let templateId: string;
beforeAll(async () => {
  bk = await resolveKit();
  const { kit } = bk;
  templateId = await kit.scanTemplate('Override desk', { actions: [SET] });
  await run(
    bk.db,
    "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.badges.enabled', 'true', 1)",
    [`org:${kit.org.id}`],
  );
});

let tapSeq = 10;
const keysets = new WeakMap<object, Awaited<ReturnType<typeof sunKeyset>>>();

/** A door handheld with a staff member signed in, a pass whose action needs a Manager, and a Manager's Secure badge. */
async function fixture(approverRole: 'manager' | 'door' = 'manager') {
  const { kit, db } = bk;
  const device = await kit.scanner({
    orgId: kit.org.id,
    templateIds: [templateId],
    settings: { staffSignIn: true },
  });
  const requester = await kit.staff('door');
  const now = kit.clock.now();
  await run(
    db,
    'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?',
    [requester.id, now, requester.id, now, now, device.id],
  );
  const target = await kit.scanPass(templateId, { tier: 'Silver' });
  const badgePass = await bk.pass({ holderEmail: 'badge@example.com' });
  let ks = keysets.get(kit);
  if (!ks) {
    ks = await sunKeyset(kit, kit.org.id);
    keysets.set(kit, ks);
  }
  const uid = nextUid('04c3');
  await enrolledSunTag(kit, ks, uid, badgePass, 5);
  kit.clock.advance(1000);
  const approver = await kit.staff(approverRole);
  const accept = (await import('./repo-staff-badge-admin.ts')).badgeTags;
  const ids = (await accept(db, kit.org.id, 'live', badgePass.id)).map((t) => t.id);
  expect((await bk.link(approver.id, badgePass.id, { accept: ids })).ok).toBe(true);
  const act = {
    idempotencyKey: key(),
    input: codeOf(target),
    clientTs: kit.clock.now(),
    actionId: 'tier',
    value: 'Gold',
  };
  const tap = async () => ({ tag: await sunTap(ks, uid, ++tapSeq), method: 'nfc' });
  const start = () =>
    kit.post(device.headers, '/approvals/override', { kind: 'act', request: act });
  const confirm = (id: string, read: unknown) =>
    kit.post(device.headers, `/approvals/override/${id}`, { read });
  return { device, requester, approver, act, tap, start, confirm };
}

const rowOf = (id: string) =>
  first<{
    state: string;
    request_hash: string;
    summary_hash: string;
    needs: string;
    scanner_id: string;
  }>(bk.db, 'SELECT * FROM scan_overrides WHERE id = ?', [id]);

async function opened(f: Awaited<ReturnType<typeof fixture>>) {
  const res = await f.start();
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as { challenge: string; summary: { holder: string | null } };
}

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
    summaryHash: row?.summary_hash ?? '',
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
    codes: { lineage: 'APPROVAL_GRANT_INVALID' },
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

  it('the summary binds the grant: another summary, request or device does not spend it', async () => {
    const f = await fixture();
    const o = await opened(f);
    await f.confirm(o.challenge, await f.tap());
    expect(await spend(f, { overrideId: o.challenge, summaryHash: 'x'.repeat(64) })).toBe(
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
