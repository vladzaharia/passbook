import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { ScanApprovalReceiptsSchema } from '../../../shared/contracts/scan-badges.ts';
import { first, run } from '../../platform/db.ts';
import { bk, fixture, opened, setupOverrides, templateId } from './override-test-fixtures.ts';
import { badgePinMisses } from './repo-badge-pin-counters.ts';
import { mailBadgeNotice } from './staff-badge-notice.ts';
import { hashBadgePin } from './staff-pin-hash.ts';

const rung: { scannerId?: string; body: object }[] = [];
vi.mock('./live.ts', async (orig) => ({
  ...(await orig<object>()),
  scanHub: () => ({
    toDevice: async (input: { scannerId?: string }, body: object) => {
      rung.push({ scannerId: input.scannerId, body });
      return 1;
    },
  }),
}));

vi.mock('./staff-badge-notice.ts', async (orig) => {
  const real = await orig<typeof import('./staff-badge-notice.ts')>();
  return { ...real, mailBadgeNotice: vi.fn(real.mailBadgeNotice) };
});

beforeAll(setupOverrides);

const PIN = '482913';
type Fx = Awaited<ReturnType<typeof fixture>>;

/** A second device with the approver signed in: where their receipts ring. */
async function approverDevice(f: Fx) {
  const { kit, db } = bk;
  const device = await kit.scanner({
    orgId: kit.org.id,
    templateIds: [templateId],
    settings: { staffSignIn: true },
  });
  await run(
    db,
    'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 1, badge_pin_mac_version = 1 WHERE id = ?',
    [await hashBadgePin(kit.env, f.approver.id, PIN), f.approver.id],
  );
  const now = kit.clock.now();
  await run(
    db,
    'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?',
    [f.approver.id, now, f.approver.id, now, now, device.id],
  );
  return device;
}

async function granted(f: Fx): Promise<string> {
  const o = await opened(f);
  const res = await f.confirm(o.challenge, await f.tap());
  expect(res.status, await res.clone().text()).toBe(200);
  return o.challenge;
}

describe('approver receipts', () => {
  it('rings only the approver devices, never the requester device', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    rung.length = 0;
    const id = await granted(f);
    await vi.waitFor(() => expect(rung.length).toBeGreaterThan(0));
    expect(rung.map((r) => r.scannerId)).toEqual([mine.id]);
    expect(rung[0]?.body).toEqual({ approval: { id } });
  });

  it('lists only the caller approvals from the last 24 hours', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    const other = await fixture();
    const otherDevice = await approverDevice(other);
    const otherId = await granted(other);
    const res = await bk.kit.get(mine.headers, '/approvals/receipts');
    expect(res.status, await res.clone().text()).toBe(200);
    const list = ScanApprovalReceiptsSchema.parse(await res.json());
    expect(list.items.map((i) => i.id)).toEqual([id]);
    expect(list.items[0]).toMatchObject({ outcome: 'granted', deviceName: expect.any(String) });
    const theirs = ScanApprovalReceiptsSchema.parse(
      await (await bk.kit.get(otherDevice.headers, '/approvals/receipts')).json(),
    );
    expect(theirs.items.map((i) => i.id)).toEqual([otherId]);
    await run(bk.db, 'UPDATE scan_overrides SET granted_at = granted_at - ? WHERE id = ?', [
      25 * 60 * 60_000,
      id,
    ]);
    const later = ScanApprovalReceiptsSchema.parse(
      await (await bk.kit.get(mine.headers, '/approvals/receipts')).json(),
    );
    expect(later.items).toEqual([]);
  });

  it('refuses the list on a device with nobody signed in', async () => {
    const f = await fixture();
    const bare = await bk.kit.scanner({
      orgId: bk.kit.org.id,
      templateIds: [templateId],
      settings: { staffSignIn: true },
    });
    expect((await bk.kit.get(bare.headers, '/approvals/receipts')).status).toBeGreaterThanOrEqual(
      400,
    );
    expect(f.device.id).not.toBe(bare.id);
  });
});

describe('device Not me', () => {
  it('needs the right PIN, and counts wrong ones until locked', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    const bad = await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: '000000' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: 'PIN_INVALID' });
    let last = 400;
    for (let i = 0; i < 12 && last !== 429; i++)
      last = (await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: '000000' })).status;
    expect(last).toBe(429);
  });

  it('ends the link, clears the PIN and audits, like the portal', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    const res = await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: PIN });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(
      await first(bk.db, 'SELECT badge_pin_hash, badge_pin_set_at FROM scan_staff WHERE id = ?', [
        f.approver.id,
      ]),
    ).toEqual({ badge_pin_hash: null, badge_pin_set_at: null });
    const link = await first<{ ended_at: number | null; disowned_at: number | null }>(
      bk.db,
      'SELECT ended_at, disowned_at FROM scan_staff_badges WHERE pass_id = ? ORDER BY rowid DESC',
      [f.badgePass.id],
    );
    expect(link?.ended_at).not.toBeNull();
    expect(link?.disowned_at).not.toBeNull();
    expect(
      await first(
        bk.db,
        "SELECT 1 AS ok FROM audit_log WHERE action = 'scan.approval.disowned' AND target_id = ?",
        [f.approver.id],
      ),
    ).not.toBeNull();
  });

  it("gives 404 for another staff member's approval", async () => {
    const f = await fixture();
    const other = await fixture();
    const theirs = await approverDevice(other);
    const id = await granted(f);
    const res = await bk.kit.post(theirs.headers, `/approvals/${id}/not-me`, { pin: PIN });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: 'APPROVAL_NOT_FOUND' });
  });
});

describe('receipt summary', () => {
  it('shows what the approver saw, holder masked, and falls back for an older grant', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    const stored = await first<{ summary: string | null }>(
      bk.db,
      'SELECT summary FROM scan_overrides WHERE id = ?',
      [id],
    );
    const shown = JSON.parse(stored?.summary ?? 'null');
    expect(shown).toMatchObject({ device: expect.any(String), action: expect.any(String) });
    const read = async () =>
      ScanApprovalReceiptsSchema.parse(
        await (await bk.kit.get(mine.headers, '/approvals/receipts')).json(),
      ).items[0];
    expect((await read())?.summary).toEqual(shown);
    expect(JSON.stringify(await read())).not.toContain(f.holderEmail);
    await run(bk.db, 'UPDATE scan_overrides SET summary = NULL WHERE id = ?', [id]);
    const old = await read();
    expect(old?.summary).toMatchObject({ holder: null, max: null, reason: null });
    expect(old?.summary.action).toBe(shown.action);
  });
});

describe('refusals', () => {
  it('refuses a kiosk and an admin console, each with its own code', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    await run(bk.db, "UPDATE scanners SET device_role = 'kiosk' WHERE id = ?", [mine.id]);
    for (const res of [
      await bk.kit.get(mine.headers, '/approvals/receipts'),
      await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: PIN }),
    ]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'KIOSK_NOT_ALLOWED' });
    }
    const admin = bk.kit.admin();
    for (const res of [
      await bk.kit.get(admin, '/approvals/receipts'),
      await bk.kit.post(admin, `/approvals/${id}/not-me`, { pin: PIN }),
    ])
      expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('gives 404 across modes and orgs', async () => {
    const f = await fixture();
    const id = await granted(f);
    const testDevice = await bk.kit.scanner({
      orgId: bk.kit.org.id,
      mode: 'test',
      templateIds: [],
      settings: { staffSignIn: true },
    });
    const other = await makeOrg(bk.kit.fx);
    const otherDevice = await bk.kit.scanner({ orgId: other.id, templateIds: [] });
    for (const d of [testDevice, otherDevice]) {
      const res = await bk.kit.post(d.headers, `/approvals/${id}/not-me`, { pin: PIN });
      expect(res.status).not.toBe(200);
      expect([404, 403]).toContain(res.status);
    }
  });

  it('locks with retryAfterSec', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    let res = await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: '000000' });
    for (let i = 0; i < 12 && res.status !== 429; i++)
      res = await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: '000000' });
    expect(res.status).toBe(429);
    const body = JSON.stringify(await res.json());
    expect(body).toContain('PIN_LOCKED');
    expect(body).toContain('retryAfterSec');
  });

  it('spends no PIN attempt on a foreign id', async () => {
    const f = await fixture();
    const other = await fixture();
    const mine = await approverDevice(f);
    const theirs = await granted(other);
    const subject = { orgId: bk.kit.org.id, scannerId: mine.id, staffId: f.approver.id };
    const before = await badgePinMisses(bk.db, subject, bk.kit.clock.now());
    const res = await bk.kit.post(mine.headers, `/approvals/${theirs}/not-me`, { pin: '000000' });
    expect(res.status).toBe(404);
    expect(await badgePinMisses(bk.db, subject, bk.kit.clock.now())).toEqual(before);
  });

  it('gives 404 for an approval older than 24 hours', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    await run(bk.db, 'UPDATE scan_overrides SET granted_at = granted_at - ? WHERE id = ?', [
      25 * 60 * 60_000,
      id,
    ]);
    const res = await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: PIN });
    expect(res.status).toBe(404);
  });

  it('refuses with its own code when no PIN is set, and spends no attempt', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    await run(bk.db, 'UPDATE scan_staff SET badge_pin_hash = NULL WHERE id = ?', [f.approver.id]);
    await run(
      bk.db,
      'UPDATE scanners SET staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?) WHERE id = ?',
      [f.approver.id, mine.id],
    );
    const subject = { orgId: bk.kit.org.id, scannerId: mine.id, staffId: f.approver.id };
    const before = await badgePinMisses(bk.db, subject, bk.kit.clock.now());
    const res = await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: PIN });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'BADGE_PIN_NOT_SET' });
    expect(await badgePinMisses(bk.db, subject, bk.kit.clock.now())).toEqual(before);
  });
});

describe('Not me, again and told', () => {
  it('mails the admins, and a repeat is a no-op without a PIN check', async () => {
    const f = await fixture();
    const mine = await approverDevice(f);
    const id = await granted(f);
    vi.mocked(mailBadgeNotice).mockClear();
    const first1 = await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: PIN });
    expect(first1.status, await first1.clone().text()).toBe(200);
    expect(mailBadgeNotice).toHaveBeenCalledTimes(1);
    expect(vi.mocked(mailBadgeNotice).mock.calls[0]?.[1]).toMatchObject({
      kind: 'override_not_me',
    });
    expect(vi.mocked(mailBadgeNotice).mock.calls[0]?.[1].admins).not.toBe(false);
    // The first Not me signs the device out; a repeat arrives from a device that is still signed in.
    const now = bk.kit.clock.now();
    await run(
      bk.db,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_until = NULL, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?',
      [f.approver.id, now, f.approver.id, now, now, mine.id],
    );
    const subject = { orgId: bk.kit.org.id, scannerId: mine.id, staffId: f.approver.id };
    const before = await badgePinMisses(bk.db, subject, bk.kit.clock.now());
    const again = await bk.kit.post(mine.headers, `/approvals/${id}/not-me`, { pin: '000000' });
    expect(again.status).toBe(200);
    expect(mailBadgeNotice).toHaveBeenCalledTimes(1);
    expect(await badgePinMisses(bk.db, subject, bk.kit.clock.now())).toEqual(before);
  });
});

describe('doorbell reach', () => {
  it('never rings another person, a stale binding or a revoked device', async () => {
    const f = await fixture();
    const live = await approverDevice(f);
    const stale = await approverDevice(f);
    const revoked = await approverDevice(f);
    const other = await fixture();
    const theirs = await approverDevice(other);
    await run(bk.db, 'UPDATE scanners SET staff_seen_at = 1 WHERE id = ?', [stale.id]);
    await run(bk.db, 'UPDATE scanners SET revoked_at = 1 WHERE id = ?', [revoked.id]);
    rung.length = 0;
    await granted(f);
    await vi.waitFor(() => expect(rung.length).toBeGreaterThan(0));
    const ids = rung.map((r) => r.scannerId);
    expect(ids).toEqual([live.id]);
    expect(ids).not.toContain(theirs.id);
  });
});
