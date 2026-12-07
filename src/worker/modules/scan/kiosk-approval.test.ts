import { beforeEach, describe, expect, it } from 'vitest';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { first, run } from '../../platform/db.ts';
import type { LastRefusal } from '../kiosk/repo-staff-menu.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { type ScanActor, scannerActor } from './actor.ts';
import { scanActorChecks, scanPrincipal } from './authority-checks.ts';
import { classifyBadgeCode } from './badge-classify.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import type { ResolvedBadge } from './badge-resolve.ts';
import { oneActApprover } from './kiosk-approval-actor.ts';
import { checkKioskApprovalBudget, reserveKioskApprovalBudget } from './kiosk-approval-budget.ts';
import {
  approvalPinNeeded,
  issueApprovalGrant,
  kioskApprovalRequestHash,
  peekApprovalGrant,
  takeApprovalPin,
} from './kiosk-approval-grant.ts';
import { consumeBadgeChallenge } from './repo-badge-challenges.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { challengeInvalid } from './staff-badge-sign-in.ts';
import { proofedScanActor } from './test-kit.ts';

let f: FlowKit;
beforeEach(async () => {
  f = await flowKit();
  await f.policy('low');
});

const kiosk = async () => {
  const d = await f.device({ deviceRole: 'kiosk' });
  const scanner = await f.scannerRow(d);
  const actor = { orgId: f.kit.org.id, mode: 'live', scanner } as unknown as ScanActor;
  return { d, scanner, actor };
};
const refusalOf = (over: Partial<LastRefusal> = {}): LastRefusal => ({
  id: 'scan-1',
  passId: 'pass-1',
  reason: 'capacity_full',
  at: f.kit.clock.now(),
  overridable: true,
  ...over,
});
const resolved = async (read: unknown) => {
  const r = await f.resolve(read, {}, await readBadgePolicy(f.kit.ctx, f.kit.org.id));
  if (!r.ok) throw new Error(`not a badge ${r.cause}`);
  return r as ResolvedBadge;
};
const rollingBadge = async () => {
  const { pass, staffId } = await f.linked();
  const rolling = await seedRolling(f.kit, pass);
  return { pass, staffId, code: await rolling.code('G') };
};
const staticBadge = async () => {
  const { read, staffId } = await f.person('482913');
  return { read: { code: read.code, method: 'camera' as const }, staffId };
};
/** Peeks the grant, then spends it on its own: what the admit's batch does in one commit. */
const takeApprovalGrant = async (
  ctx: typeof f.kit.ctx,
  actor: ScanActor,
  grant: string,
  refusal: LastRefusal,
) => {
  const row = await peekApprovalGrant(ctx, actor, grant, refusal);
  const taken = await consumeBadgeChallenge(ctx.env.DB, actor.orgId, {
    id: row.id,
    scannerId: row.scannerId,
    purpose: 'override',
    now: ctx.clock.now(),
    staffId: row.staffId,
    requestHash: row.requestHash,
  });
  if (!taken) throw challengeInvalid();
  return taken;
};
const invalid = (p: Promise<unknown>) =>
  expect(p).rejects.toMatchObject({ code: 'BADGE_CHALLENGE_INVALID' });

describe('classifyBadgeCode', () => {
  it('is true for a linked pass and false for a guest pass, without spending anything', async () => {
    const { actor } = await kiosk();
    const { read } = await staticBadge();
    const guest = await f.kit.scanPass(f.templateId);
    expect(await classifyBadgeCode(f.kit.ctx, actor, read.code, 'camera')).toBe(true);
    expect(await classifyBadgeCode(f.kit.ctx, actor, guest.scanCode ?? '', 'camera')).toBe(false);
    expect(await classifyBadgeCode(f.kit.ctx, actor, 'ZZZZ-NOPE', 'camera')).toBe(false);
    expect(await f.challengeRows()).toBe(0);
  });

  it('does not burn a rolling code: the same read still resolves afterwards', async () => {
    const { actor } = await kiosk();
    const { code } = await rollingBadge();
    expect(await classifyBadgeCode(f.kit.ctx, actor, code, 'camera')).toBe(true);
    expect(await classifyBadgeCode(f.kit.ctx, actor, code, 'camera')).toBe(true);
    expect(await f.resolve({ code, method: 'camera' })).toMatchObject({
      ok: true,
      factor: 'rolling',
    });
    expect(await f.countOf('pass_rolling_marks', '1 = 1', [])).toBe(0);
  });

  it('is false with badges off, and true for a linked badge whose rolling step was used', async () => {
    const { actor } = await kiosk();
    const { pass, code } = await rollingBadge();
    await f.kit.env.DB.prepare(
      "INSERT INTO pass_rolling_marks (pass_id, channel, step) VALUES (?, 'G', 1e12)",
    )
      .bind(pass.id)
      .run();
    expect(await classifyBadgeCode(f.kit.ctx, actor, code, 'camera')).toBe(true);
    await f.setting('scan.badges.enabled', false);
    expect(await classifyBadgeCode(f.kit.ctx, actor, code, 'camera')).toBe(false);
  });
});

describe('approval grant', () => {
  it('binds the hash to the kind, the refusal and the kiosk', async () => {
    const r = refusalOf();
    const a = await kioskApprovalRequestHash('kiosk_admit', r, 's1');
    expect(a).not.toBe(await kioskApprovalRequestHash('kiosk_admit_pinned', r, 's1'));
    expect(a).not.toBe(await kioskApprovalRequestHash('kiosk_admit', refusalOf({ id: 'x' }), 's1'));
    expect(a).not.toBe(await kioskApprovalRequestHash('kiosk_admit', r, 's2'));
  });

  it('a rolling read is a single-use grant for about 60 s', async () => {
    const { d, actor } = await kiosk();
    const { code } = await rollingBadge();
    const badge = await resolved({ code, method: 'camera' });
    const policy = (await readBadgePolicy(f.kit.ctx, f.kit.org.id)).policy;
    expect(approvalPinNeeded(badge, policy, actor.scanner ?? {})).toBe('none');
    const refusal = refusalOf();
    const g = await issueApprovalGrant(f.kit.ctx, actor, badge, refusal, 'kiosk_admit');
    expect(g.expiresAt).toBe(f.kit.clock.now() + BADGE_LIMITS.challengeMs);
    // the PIN step is not for a read that met the level
    await invalid(takeApprovalPin(f.kit.ctx, actor, g.grant, refusal, '482913'));
    const row = await takeApprovalGrant(f.kit.ctx, actor, g.grant, refusal);
    expect(row.staffId).toBe(badge.staffId);
    expect(row.scannerId).toBe(d.id);
    // replay
    await invalid(takeApprovalGrant(f.kit.ctx, actor, g.grant, refusal));
  });

  it('dies after its TTL and never outlives the refusal window', async () => {
    const { actor } = await kiosk();
    const { code } = await rollingBadge();
    const badge = await resolved({ code, method: 'camera' });
    const refusal = refusalOf();
    const g = await issueApprovalGrant(f.kit.ctx, actor, badge, refusal, 'kiosk_admit');
    f.kit.clock.advance(BADGE_LIMITS.challengeMs + 1);
    await invalid(takeApprovalGrant(f.kit.ctx, actor, g.grant, refusal));
    const next = await rollingBadge();
    const again = await resolved({ code: next.code, method: 'camera' });
    const old = refusalOf({ at: f.kit.clock.now() - 100_000 });
    const short = await issueApprovalGrant(f.kit.ctx, actor, again, old, 'kiosk_admit');
    expect(short.expiresAt).toBe(old.at + 120_000);
    const gone = refusalOf({ at: f.kit.clock.now() - 121_000 });
    await invalid(issueApprovalGrant(f.kit.ctx, actor, again, gone, 'kiosk_admit'));
  });

  it('holds only for the newest refusal, the pass and the kiosk it was made for', async () => {
    const { actor } = await kiosk();
    const other = await kiosk();
    const { code } = await rollingBadge();
    const badge = await resolved({ code, method: 'camera' });
    const refusal = refusalOf();
    const g = await issueApprovalGrant(f.kit.ctx, actor, badge, refusal, 'kiosk_admit');
    await invalid(takeApprovalGrant(f.kit.ctx, actor, g.grant, refusalOf({ id: 'newer' })));
    await invalid(takeApprovalGrant(f.kit.ctx, actor, g.grant, refusalOf({ reason: 'x' })));
    await invalid(takeApprovalGrant(f.kit.ctx, other.actor, g.grant, refusal));
    // none of those spent it
    await takeApprovalGrant(f.kit.ctx, actor, g.grant, refusal);
  });

  it('a static read asks for the PIN first: the plain grant never admits, the pinned one does', async () => {
    const { actor } = await kiosk();
    const { read } = await staticBadge();
    const badge = await resolved(read);
    const policy = (await readBadgePolicy(f.kit.ctx, f.kit.org.id)).policy;
    expect(approvalPinNeeded(badge, policy, actor.scanner ?? {})).toBe('personal');
    const refusal = refusalOf();
    const ask = await issueApprovalGrant(f.kit.ctx, actor, badge, refusal, 'kiosk_admit');
    await invalid(takeApprovalGrant(f.kit.ctx, actor, ask.grant, refusal));
    await takeApprovalPin(f.kit.ctx, actor, ask.grant, refusal, '482913');
    const pinned = await issueApprovalGrant(f.kit.ctx, actor, badge, refusal, 'kiosk_admit_pinned');
    await invalid(takeApprovalPin(f.kit.ctx, actor, pinned.grant, refusal, '482913'));
    await takeApprovalGrant(f.kit.ctx, actor, pinned.grant, refusal);
    await invalid(takeApprovalGrant(f.kit.ctx, actor, pinned.grant, refusal));
  });

  it('a static read without a personal PIN needs nothing it can reach', async () => {
    const { actor } = await kiosk();
    const { read } = await f.person();
    const badge = await resolved({ code: read.code, method: 'camera' });
    const policy = (await readBadgePolicy(f.kit.ctx, f.kit.org.id)).policy;
    expect(approvalPinNeeded(badge, policy, actor.scanner ?? {})).toBeNull();
    const refusal = refusalOf();
    await invalid(issueApprovalGrant(f.kit.ctx, actor, badge, refusal, 'kiosk_admit_pinned'));
    await invalid(issueApprovalGrant(f.kit.ctx, actor, badge, refusal, 'kiosk_admit'));
  });

  it('keeps the grant apart from a sign-in challenge', async () => {
    const { actor, d } = await kiosk();
    const { read } = await staticBadge();
    const asked = await f.body<{ challenge: string }>(
      await f.badge(d, { ...read, method: 'camera' }),
    );
    expect(asked.challenge).toBeUndefined();
    await f.policy('high');
    const pin = await f.body<{ challenge: string }>(
      await f.badge(d, { ...read, method: 'camera' }),
    );
    await invalid(takeApprovalPin(f.kit.ctx, actor, pin.challenge, refusalOf(), '482913'));
  });
});

describe('approval budget', () => {
  const sum = async (key: string) =>
    (
      await first<{ n: number | null }>(
        f.db,
        'SELECT SUM(count) AS n FROM counters WHERE key = ?',
        [key],
      )
    )?.n ?? 0;
  const auditRows = async () =>
    f.countOf('audit_log', "action = 'scan.kiosk.approval_refused'", []);

  it('allows 10 an hour per staff member across kiosks, then caps with one audit row', async () => {
    const a = await kiosk();
    const b = await kiosk();
    for (let i = 0; i < BADGE_LIMITS.kioskApprovalsPerStaffHour; i++)
      await reserveKioskApprovalBudget(f.kit.ctx, i % 2 ? a.scanner : b.scanner, 'staff-1');
    for (let i = 0; i < 2; i++)
      await expect(
        reserveKioskApprovalBudget(f.kit.ctx, a.scanner, 'staff-1'),
      ).rejects.toMatchObject({
        code: 'KIOSK_APPROVAL_CAPPED',
      });
    expect(await auditRows()).toBe(1);
    // a capped try spends nothing on the kiosk
    expect(await sum(`scan:kapprove:d:${a.scanner.id}`)).toBe(5);
    await reserveKioskApprovalBudget(f.kit.ctx, a.scanner, 'staff-2');
    f.kit.clock.advance(3_600_000);
    await reserveKioskApprovalBudget(f.kit.ctx, a.scanner, 'staff-1');
  });

  it('allows 20 an hour per kiosk, and a refund gives the slot back', async () => {
    const { scanner } = await kiosk();
    let refund = async () => {};
    for (let i = 0; i < BADGE_LIMITS.kioskApprovalsPerDeviceHour; i++)
      refund = await reserveKioskApprovalBudget(f.kit.ctx, scanner, `bulk-${i}`);
    await expect(reserveKioskApprovalBudget(f.kit.ctx, scanner, 'bulk-new')).rejects.toMatchObject({
      code: 'KIOSK_APPROVAL_CAPPED',
    });
    await refund();
    await reserveKioskApprovalBudget(f.kit.ctx, scanner, 'bulk-new');
  });
});

describe('approval PIN tries', () => {
  const PIN = '482913';
  const asked = async () => {
    const k = await kiosk();
    const { read, staffId } = await staticBadge();
    const badge = await resolved(read);
    const refusal = refusalOf();
    const g = await issueApprovalGrant(f.kit.ctx, k.actor, badge, refusal, 'kiosk_admit');
    return { ...k, g, refusal, staffId };
  };

  it('counts a wrong PIN as a try, locks at the limit and refuses a right PIN after', async () => {
    const { actor, g, refusal } = await asked();
    for (let i = 0; i < 3; i++)
      await expect(
        takeApprovalPin(f.kit.ctx, actor, g.grant, refusal, '000000'),
      ).rejects.toMatchObject({ code: 'PIN_INVALID' });
    await invalid(takeApprovalPin(f.kit.ctx, actor, g.grant, refusal, PIN));
  });

  it('a right PIN after a wrong one takes the challenge once', async () => {
    const { actor, g, refusal, staffId } = await asked();
    await expect(
      takeApprovalPin(f.kit.ctx, actor, g.grant, refusal, '000000'),
    ).rejects.toMatchObject({ code: 'PIN_INVALID' });
    const taken = await takeApprovalPin(f.kit.ctx, actor, g.grant, refusal, PIN);
    expect(taken.row.staffId).toBe(staffId);
    expect(taken.rehash).toBeNull();
    await invalid(takeApprovalPin(f.kit.ctx, actor, g.grant, refusal, PIN));
  });

  it('returns the hash on the current MAC root when the PIN was made under an older one', async () => {
    const { actor, g, refusal, staffId } = await asked();
    const old = await f.setPin(staffId, PIN, 1);
    const env = f.kit.env as unknown as Record<string, string | undefined>;
    const before = { v: env.MAC_KEY_VERSION, p: env.MAC_KEY_VERSION_PREVIOUS };
    env.KEK_V2 = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
    env.MAC_KEY_VERSION = '2';
    env.MAC_KEY_VERSION_PREVIOUS = '1';
    try {
      const taken = await takeApprovalPin(f.kit.ctx, actor, g.grant, refusal, PIN);
      expect(taken.rehash).toMatchObject({ macVersion: 2, from: old });
    } finally {
      env.KEK_V2 = undefined;
      env.MAC_KEY_VERSION = before.v;
      env.MAC_KEY_VERSION_PREVIOUS = before.p;
    }
  });

  it('the read-only cap check takes no slot and refuses at the cap', async () => {
    const { scanner } = await kiosk();
    await checkKioskApprovalBudget(f.kit.ctx, scanner, 'ro-staff');
    expect(
      await first<{ n: number }>(f.db, 'SELECT COUNT(*) AS n FROM counters WHERE key = ?', [
        `scan:kapprove:s:ro-staff`,
      ]),
    ).toMatchObject({ n: 0 });
    for (let i = 0; i < BADGE_LIMITS.kioskApprovalsPerStaffHour; i++)
      await reserveKioskApprovalBudget(f.kit.ctx, scanner, 'ro-staff');
    await expect(checkKioskApprovalBudget(f.kit.ctx, scanner, 'ro-staff')).rejects.toMatchObject({
      code: 'KIOSK_APPROVAL_CAPPED',
    });
  });
});

describe('one-act approver', () => {
  const setup = async () => {
    const k = await kiosk();
    const base = scannerActor(f.kit.ctx, k.scanner, 'live', 'cookie', {
      event: null,
      templateIds: [],
    });
    const actor = await proofedScanActor(f.kit.ctx, base);
    const { code, staffId } = await rollingBadge();
    const badge = await resolved({ code, method: 'camera' });
    const refusal = refusalOf();
    const g = await issueApprovalGrant(f.kit.ctx, k.actor, badge, refusal, 'kiosk_admit');
    const row = await takeApprovalGrant(f.kit.ctx, k.actor, g.grant, refusal);
    return { ...k, actor, row, staffId, g, refusal };
  };
  // One write under the approver's own checks: what an admit does to be accepted or refused.
  const act = async (approver: ScanActor) => {
    const now = f.kit.ctx.clock.now();
    const scanner = approver.scanner;
    if (!scanner) throw new Error('no scanner');
    const g = grant(f.kit.ctx, {
      purpose: 'org_mode.scan.staff.step_up',
      principal: scanPrincipal(approver),
      checks: scanActorChecks(approver, { now }),
      target: scanner.id,
      codes: {
        config: 'SCAN_STAFF_CHANGED',
        lineage: 'SCAN_STAFF_CHANGED',
        stale: 'BADGE_NOT_ACCEPTED',
        staff: 'BADGE_NOT_ACCEPTED',
        org: 'BADGE_NOT_ACCEPTED',
      },
    });
    g.update('scanners', {
      set: { updated_at: maxNow(now) },
      where: { id: scanner.id },
      returning: ['id'],
    });
    await grantedBatchWith(f.db, [g], []);
  };

  it('admits one act as the person, with the kiosk as the device and no binding', async () => {
    const { actor, row, staffId, scanner } = await setup();
    const approver = await oneActApprover(f.kit.ctx, actor, row, 'manager');
    expect(approver?.staff?.id).toBe(staffId);
    expect(approver?.role).toBe('manager');
    expect(approver?.scanner?.id).toBe(scanner.id);
    expect(scanner.staffId).toBeNull();
    if (!approver) throw new Error('refused');
    await act(approver);
  });

  it('is single use: the grant cannot be taken a second time', async () => {
    const { actor, g, refusal } = await setup();
    await invalid(takeApprovalGrant(f.kit.ctx, actor, g.grant, refusal));
  });

  it('refuses a disabled, demoted or removed person at take time', async () => {
    const a = await setup();
    await run(f.db, "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [a.staffId]);
    expect(await oneActApprover(f.kit.ctx, a.actor, a.row, 'manager')).toBeNull();
    expect(await oneActApprover(f.kit.ctx, a.actor, a.row, 'desk')).toBeNull();
    const b = await setup();
    await run(f.db, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      f.kit.clock.now(),
      b.staffId,
    ]);
    expect(await oneActApprover(f.kit.ctx, b.actor, b.row, 'door')).toBeNull();
  });

  it('refuses a person whose epoch moved between issue and take', async () => {
    const a = await setup();
    await run(f.db, 'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = ?', [a.staffId]);
    expect(await oneActApprover(f.kit.ctx, a.actor, a.row, 'door')).toBeNull();
    // and a grant not yet taken is refused by the take itself
    const b = await kiosk();
    const { code, staffId } = await rollingBadge();
    const badge = await resolved({ code, method: 'camera' });
    const refusal = refusalOf();
    const g = await issueApprovalGrant(f.kit.ctx, b.actor, badge, refusal, 'kiosk_admit');
    await run(f.db, 'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = ?', [staffId]);
    await invalid(takeApprovalGrant(f.kit.ctx, b.actor, g.grant, refusal));
  });

  it('is refused by the write once the person is disabled after the approver was built', async () => {
    const { actor, row, staffId } = await setup();
    const approver = await oneActApprover(f.kit.ctx, actor, row, 'manager');
    if (!approver) throw new Error('refused');
    await run(f.db, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      f.kit.clock.now(),
      staffId,
    ]);
    await expect(act(approver)).rejects.toBeDefined();
  });
});
