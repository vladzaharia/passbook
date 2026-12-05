import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ScanApprovalReceiptListSchema } from '../../../shared/contracts/scan-badges.ts';
import { first, run } from '../../platform/db.ts';
import { bk, fixture, opened, setupOverrides, templateId } from './override-test-fixtures.ts';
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
    const list = ScanApprovalReceiptListSchema.parse(await res.json());
    expect(list.items.map((i) => i.id)).toEqual([id]);
    expect(list.items[0]).toMatchObject({ outcome: 'granted', deviceName: expect.any(String) });
    const theirs = ScanApprovalReceiptListSchema.parse(
      await (await bk.kit.get(otherDevice.headers, '/approvals/receipts')).json(),
    );
    expect(theirs.items.map((i) => i.id)).toEqual([otherId]);
    await run(bk.db, 'UPDATE scan_overrides SET granted_at = granted_at - ? WHERE id = ?', [
      25 * 60 * 60_000,
      id,
    ]);
    const later = ScanApprovalReceiptListSchema.parse(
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
