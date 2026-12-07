import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanner, makeUser } from '../../../../test/helpers/index.ts';
import { grantedBatch } from '../../platform/authority.ts';
import { first, run } from '../../platform/db.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { adminActorOf, audited } from './repo-admin-grant.ts';
import { consumeBadgeChallenge, createBadgeChallenge } from './repo-badge-challenges.ts';
import {
  BADGE_PIN_MISSES_PER_DEVICE,
  BADGE_PIN_MISSES_PER_PERSON,
  badgePinMisses,
  releaseBadgePinAttempt,
  reserveBadgePinAttempt,
} from './repo-badge-pin-counters.ts';
import { addStaffBadgeLink, findActiveBadgeByPass } from './repo-staff-badges.ts';
import { startScanCredentialTransfer } from './test-kit.ts';

let t: BadgeKit;
beforeAll(async () => {
  t = await badgeKit();
});

const NOW = 1_000_000;
const HOLDER = 'holder@example.test';
const orgId = () => t.kit.org.id;

async function challenge(input: {
  scannerId: string;
  staffId: string | null;
  badgeId?: string | null;
  purpose?: 'sign_in' | 'step_up' | 'override';
  requestHash?: string;
  org?: string;
}) {
  const id = t.kit.fx.ids.id();
  await createBadgeChallenge(t.db, input.org ?? orgId(), {
    id,
    scannerId: input.scannerId,
    staffId: input.staffId,
    badgeId: input.badgeId ?? null,
    purpose: input.purpose ?? 'step_up',
    factor: 'static',
    requestHash: input.requestHash,
    now: NOW,
    ttlMs: 60_000,
  });
  return id;
}
const linkedBadge = async () => {
  const staff = await t.kit.staff('door');
  const pass = await t.pass({ holderEmail: HOLDER });
  expect(await t.link(staff.id, pass.id)).toEqual({ ok: true });
  const [row] = await t.badgeRows('pass_id = ?', [pass.id]);
  return { staff, pass, badgeId: row?.id ?? '' };
};

describe('M1 a challenge is filed only inside one org and mode', () => {
  it('refuses a scanner, a person or a badge from elsewhere', async () => {
    const scanner = await t.kit.scanner();
    const { staff, badgeId } = await linkedBadge();
    const foreignScanner = await makeScanner(t.kit.fx, { orgId: t.foreignOrg.id });
    const foreignStaff = await t.foreignStaff();
    const other = await t.kit.staff('door');
    const testScanner = await t.kit.scanner({ mode: 'test' });
    const ended = await linkedBadge();
    await t.end(ended.badgeId, 'unlinked', NOW);

    const refused = (input: Parameters<typeof challenge>[0]) =>
      challenge(input).then(
        () => 'filed',
        (e: Error) => /challenge_\w+/.exec(String(e.message))?.[0] ?? 'other',
      );
    expect(await refused({ scannerId: foreignScanner.id, staffId: staff.id })).toBe(
      'challenge_scanner_org',
    );
    expect(await refused({ scannerId: scanner.id, staffId: foreignStaff.id })).toBe(
      'challenge_staff_org',
    );
    expect(await refused({ scannerId: scanner.id, staffId: other.id, badgeId })).toBe(
      'challenge_badge',
    );
    expect(
      await refused({ scannerId: scanner.id, staffId: ended.staff.id, badgeId: ended.badgeId }),
    ).toBe('challenge_badge');
    expect(await refused({ scannerId: testScanner.id, staffId: staff.id, badgeId })).toBe(
      'challenge_badge',
    );
    expect(await refused({ scannerId: scanner.id, staffId: null, badgeId })).toBe(
      'challenge_badge_staff',
    );
    expect(await refused({ scannerId: scanner.id, staffId: staff.id, badgeId })).toBe('filed');
  });
});

describe('M1 consume checks the person, the request and the epoch', () => {
  it('takes the challenge only for its own person and request hash', async () => {
    const scanner = await t.kit.scanner();
    const staff = await t.kit.staff('door');
    const other = await t.kit.staff('door');
    const id = await challenge({ scannerId: scanner.id, staffId: staff.id, requestHash: 'h1' });
    const base = { id, scannerId: scanner.id, purpose: 'step_up' as const, now: NOW + 1 };
    expect(
      await consumeBadgeChallenge(t.db, orgId(), { ...base, staffId: other.id, requestHash: 'h1' }),
    ).toBeNull();
    expect(
      await consumeBadgeChallenge(t.db, orgId(), { ...base, staffId: staff.id, requestHash: null }),
    ).toBeNull();
    expect(
      await consumeBadgeChallenge(t.db, orgId(), { ...base, staffId: null, requestHash: 'h1' }),
    ).toBeNull();
    expect(
      await consumeBadgeChallenge(t.db, orgId(), { ...base, staffId: staff.id, requestHash: 'h2' }),
    ).toBeNull();
    expect(
      await consumeBadgeChallenge(t.db, orgId(), { ...base, staffId: staff.id, requestHash: 'h1' }),
    ).toMatchObject({ id, requestHash: 'h1' });
  });

  it('refuses once the person auth epoch has moved', async () => {
    const scanner = await t.kit.scanner();
    const staff = await t.kit.staff('door');
    const id = await challenge({ scannerId: scanner.id, staffId: staff.id });
    await run(t.db, "UPDATE scan_staff SET role = 'manager' WHERE id = ?", [staff.id]);
    const taken = await consumeBadgeChallenge(t.db, orgId(), {
      id,
      scannerId: scanner.id,
      purpose: 'step_up',
      now: NOW + 1,
      staffId: staff.id,
      requestHash: null,
    });
    expect(taken).toBeNull();
    const row = await first<{ consumed_at: number | null }>(
      t.db,
      'SELECT consumed_at FROM scan_badge_challenges WHERE id = ?',
      [id],
    );
    expect(row?.consumed_at).toBeNull();
  });
});

describe('M2 PIN attempts are reserved before the check', () => {
  const subject = async () => ({
    orgId: orgId(),
    scannerId: (await t.kit.scanner()).id,
    staffId: (await t.kit.staff('door')).id,
  });

  it('parallel guesses cannot pass the per-device cap', async () => {
    const s = await subject();
    const out = await Promise.all(
      Array.from({ length: 12 }, () => reserveBadgePinAttempt(t.db, s, NOW)),
    );
    expect(out.filter((r) => r.reserved)).toHaveLength(BADGE_PIN_MISSES_PER_DEVICE);
    expect((await badgePinMisses(t.db, s, NOW)).device).toBe(BADGE_PIN_MISSES_PER_DEVICE);
    expect((await badgePinMisses(t.db, s, NOW)).person).toBe(BADGE_PIN_MISSES_PER_DEVICE);
  });

  it('parallel guesses across devices stop at the per-person cap', async () => {
    const s = await subject();
    const scanners = await Promise.all(Array.from({ length: 6 }, () => t.kit.scanner()));
    const out = await Promise.all(
      scanners.flatMap((sc) =>
        Array.from({ length: 5 }, () =>
          reserveBadgePinAttempt(t.db, { ...s, scannerId: sc.id }, NOW),
        ),
      ),
    );
    expect(out.filter((r) => r.reserved)).toHaveLength(BADGE_PIN_MISSES_PER_PERSON);
    expect((await badgePinMisses(t.db, s, NOW)).person).toBe(BADGE_PIN_MISSES_PER_PERSON);
  });

  it('a release gives one attempt back and never goes below zero', async () => {
    const s = await subject();
    await reserveBadgePinAttempt(t.db, s, NOW);
    await releaseBadgePinAttempt(t.db, s, NOW);
    await releaseBadgePinAttempt(t.db, s, NOW);
    expect(await badgePinMisses(t.db, s, NOW)).toMatchObject({ device: 0, person: 0 });
  });
});

describe('M3 the link builders commit inside a grant with the audit row', () => {
  it('links and audits in one batch; a refused link writes no audit row', async () => {
    const staff = await t.kit.staff('door');
    const pass = await t.pass({ holderEmail: HOLDER });
    const authority = await t.authorityIn('live');
    const entry = (targetId: string) => ({
      orgId: orgId(),
      ...adminActorOf(authority, t.adminId),
      action: 'scan_staff.create' as const,
      targetType: 'scan_staff',
      targetId,
      detail: { badge: true },
    });
    const g = await t.grantIn('live');
    const id = t.kit.fx.ids.id();
    addStaffBadgeLink(g, {
      id,
      staffId: staff.id,
      passId: pass.id,
      createdByUserId: t.adminId,
      now: NOW,
    });
    g.add(audited(g, t.kit.ctx, entry(staff.id)));
    await grantedBatch(t.db, [g]);
    expect(await t.badgeRows('id = ?', [id])).toHaveLength(1);
    expect(await t.countOf('audit_log', 'target_id = ?', [staff.id])).toBe(1);

    const again = await t.grantIn('live');
    addStaffBadgeLink(again, {
      id: t.kit.fx.ids.id(),
      staffId: staff.id,
      passId: pass.id,
      createdByUserId: null,
      now: NOW,
    });
    again.add(audited(again, t.kit.ctx, entry(staff.id)));
    await expect(grantedBatch(t.db, [again])).rejects.toThrow();
    expect(await t.countOf('audit_log', 'target_id = ?', [staff.id])).toBe(1);
  });

  it('end and end-all in the other mode change nothing', async () => {
    const { staff, badgeId } = await linkedBadge();
    expect(await t.end(badgeId, 'unlinked', NOW, 'test')).toBe(false);
    expect((await t.badgeRows('id = ?', [badgeId]))[0]?.ended_at).toBeNull();
    expect(await t.end(badgeId, 'unlinked', NOW, 'live')).toBe(true);
    expect(staff.id).toBeTruthy();
  });
});

describe('L2 REPLACE cannot take a linked pass over', () => {
  it.each(['new id', 'same id'])('is refused with %s', async (which) => {
    const { staff, pass, badgeId } = await linkedBadge();
    const other = await t.kit.staff('door');
    const id = which === 'same id' ? badgeId : t.kit.fx.ids.id();
    const replace = run(
      t.db,
      `INSERT OR REPLACE INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [id, orgId(), which === 'same id' ? staff.id : other.id, pass.id, NOW],
    );
    await expect(replace).rejects.toThrow(
      which === 'same id' ? /badge_id_taken/ : /badge_pass_linked/,
    );
    expect((await t.badgeRows('pass_id = ?', [pass.id]))[0]?.ended_at).toBeNull();
  });

  it('N2 is refused for a taken id on another, unlinked pass', async () => {
    const { staff, pass, badgeId } = await linkedBadge();
    const free = await t.pass({ holderEmail: HOLDER });
    const epoch = async () =>
      (
        await first<{ auth_epoch: number }>(
          t.db,
          'SELECT auth_epoch FROM scan_staff WHERE id = ?',
          [staff.id],
        )
      )?.auth_epoch;
    const before = await epoch();
    const replace = run(
      t.db,
      `INSERT OR REPLACE INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [badgeId, orgId(), staff.id, free.id, NOW],
    );
    await expect(replace).rejects.toThrow(/badge_id_taken/);
    expect((await t.badgeRows('id = ?', [badgeId]))[0]).toMatchObject({
      pass_id: pass.id,
      ended_at: null,
    });
    expect(await epoch()).toBe(before);
  });
});

describe('L1 and L3 what ends a link', () => {
  const linkOf = async (passId: string) => (await t.badgeRows('pass_id = ?', [passId]))[0];

  it('a first claim keeps the link; a later owner change ends it at the latest known time', async () => {
    const user = await makeUser(t.kit.fx);
    const staff = await t.kit.staff('door');
    const pass = await t.pass({ holderEmail: user.primaryEmail });
    expect(await t.link(staff.id, pass.id)).toEqual({ ok: true });
    await startScanCredentialTransfer(t.kit, pass.id, {
      target: { holderEmail: user.primaryEmail, ownerUserId: user.id },
    });
    expect((await linkOf(pass.id))?.ended_at).toBeNull();
    const modified = await first<{ modified_at: number }>(
      t.db,
      'SELECT modified_at FROM passes WHERE id = ?',
      [pass.id],
    );
    const second = await makeUser(t.kit.fx);
    await startScanCredentialTransfer(t.kit, pass.id, {
      target: { holderEmail: second.primaryEmail, ownerUserId: second.id },
    });
    const row = await linkOf(pass.id);
    expect(row?.end_cause).toBe('holder_changed');
    const after = await first<{ modified_at: number }>(
      t.db,
      'SELECT modified_at FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(row?.ended_at).toBe(
      Math.max(after?.modified_at ?? 0, modified?.modified_at ?? 0, row?.created_at ?? 0),
    );
  });

  it('N1 a first claim by an account that does not own the address ends the link', async () => {
    const stranger = await makeUser(t.kit.fx);
    const staff = await t.kit.staff('door');
    const pass = await t.pass({ holderEmail: HOLDER });
    expect(await t.link(staff.id, pass.id)).toEqual({ ok: true });
    // A transfer whose target owner does not own the unchanged address, finished the way the pass
    // guards allow: the generation bump, then the holder write with fresh credentials.
    await run(
      t.db,
      `INSERT INTO pass_credential_transfers
       (id, pass_id, org_id, mode, state, source_generation, source_version, source_revision, source_row_version,
        source_lifecycle_generation, source_link_generation, requested_by_type, requested_at,
        target_holder_email, target_owner_user_id)
       SELECT ?, p.id, p.org_id, p.mode, 'pending', p.credential_generation, p.version, p.revision, p.row_version,
        p.lifecycle_generation, p.link_generation + 1, 'system', ?, p.holder_email, ? FROM passes p WHERE p.id = ?`,
      [t.kit.fx.ids.id(), NOW, stranger.id, pass.id],
    );
    await run(
      t.db,
      `UPDATE passes SET credential_generation = credential_generation + 1,
         link_generation = link_generation + 1, download_token = 'h1:n1-download' WHERE id = ?`,
      [pass.id],
    );
    await run(
      t.db,
      `UPDATE passes SET owner_user_id = ?, version = version + 1, serial = serial || '-n1',
         auth_token = 'h1:n1-auth', scan_code = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', object_key = 'n1-object', modified_at = ?
       WHERE id = ?`,
      [stranger.id, NOW + 5, pass.id],
    );
    expect(await linkOf(pass.id)).toMatchObject({ end_cause: 'holder_changed' });
  });

  it('a staff member moved to another org ends their links', async () => {
    const { staff, pass } = await linkedBadge();
    await run(t.db, 'UPDATE scan_staff SET org_id = ? WHERE id = ?', [t.foreignOrg.id, staff.id]);
    expect(await linkOf(pass.id)).toMatchObject({ end_cause: 'staff_removed' });
  });
});

describe('L4 the pass lookup is per mode', () => {
  it('finds the link in its mode only', async () => {
    const { pass, staff } = await linkedBadge();
    expect(await findActiveBadgeByPass(t.db, orgId(), pass.id, 'live')).toMatchObject({
      staffId: staff.id,
    });
    expect(await findActiveBadgeByPass(t.db, orgId(), pass.id, 'test')).toBeNull();
  });
});
