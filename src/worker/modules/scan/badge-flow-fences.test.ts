import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const PIN = '482913';

/** A challenge is out: the read is done, the PIN step is the commit. */
async function asked() {
  await f.policy('high');
  const p = await f.person(PIN);
  const d = await f.device();
  const { challenge } = await f.body<{ challenge: string }>(await f.badge(d, p.read));
  return { ...p, d, challenge };
}

async function refused(d: Awaited<ReturnType<typeof f.device>>, challenge: string) {
  const res = await f.badgePin(d, challenge, PIN);
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(res.status).not.toBe(422);
  expect((await f.bound(d)).staff_id).toBeNull();
}

const linkIdOf = async (staffId: string) =>
  (
    await first<{ id: string }>(f.db, 'SELECT id FROM scan_staff_badges WHERE staff_id = ?', [
      staffId,
    ])
  )?.id ?? '';

describe('fences between the read and the commit', () => {
  it('commits when nothing changed', async () => {
    const { d, challenge } = await asked();
    expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
  });

  it('refuses when the link ended after the read', async () => {
    const { d, challenge, staffId } = await asked();
    expect(await f.end(await linkIdOf(staffId), 'unlinked', f.kit.clock.now())).toBe(true);
    await refused(d, challenge);
  });

  it('refuses when the pass was voided after the read', async () => {
    const { d, challenge, pass } = await asked();
    await run(f.db, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    await refused(d, challenge);
  });

  it('refuses when the template was deleted after the read', async () => {
    const { d, challenge } = await asked();
    await run(f.db, "UPDATE templates SET status = 'deleted' WHERE id = ?", [f.templateId]);
    try {
      await refused(d, challenge);
    } finally {
      await run(f.db, "UPDATE templates SET status = 'active' WHERE id = ?", [f.templateId]);
    }
  });

  it('refuses when the staff member was disabled after the read', async () => {
    const { d, challenge, staffId } = await asked();
    await run(f.db, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      f.kit.clock.now(),
      staffId,
    ]);
    await refused(d, challenge);
  });

  it('refuses when the staff epoch moved after the read', async () => {
    const { d, challenge, staffId } = await asked();
    await run(f.db, "UPDATE scan_staff SET role = 'door' WHERE id = ?", [staffId]);
    await refused(d, challenge);
  });

  it('refuses when the badge policy changed after the read', async () => {
    const { d, challenge } = await asked();
    await f.policy('medium');
    await refused(d, challenge);
    await f.policy('high');
  });

  it('refuses when the PIN changed after the read', async () => {
    const { d, challenge, staffId } = await asked();
    await f.setPin(staffId, '135790');
    const res = await f.badgePin(d, challenge, PIN);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('refuses when the org was suspended after the read', async () => {
    const { d, challenge } = await asked();
    await run(f.db, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [f.kit.org.id]);
    try {
      const res = await f.badgePin(d, challenge, PIN);
      expect(res.status).toBeGreaterThanOrEqual(400);
    } finally {
      await run(f.db, "UPDATE orgs SET status = 'active' WHERE id = ?", [f.kit.org.id]);
    }
    expect((await f.bound(d)).staff_id).toBeNull();
  });
});

describe('the binding after sign-in', () => {
  async function signedIn() {
    await f.policy('low');
    const p = await f.person();
    const d = await f.device();
    expect((await f.badge(d, p.read)).status).toBe(200);
    expect((await f.session(d)).status).toBe(200);
    return { ...p, d };
  }
  async function ended(d: Awaited<ReturnType<typeof f.device>>) {
    await f.session(d);
    expect((await f.bound(d)).staff_id).toBeNull();
  }

  it('ends on the next request after the link is removed', async () => {
    const { d, staffId } = await signedIn();
    await f.end(await linkIdOf(staffId), 'unlinked', f.kit.clock.now());
    await ended(d);
  });

  it('ends on the next request after every link of the person is removed', async () => {
    const { d, staffId } = await signedIn();
    await f.endAll(staffId, 'unlinked', f.kit.clock.now());
    await ended(d);
  });

  it('ends on the next request after the pass is voided', async () => {
    const { d, pass } = await signedIn();
    await run(f.db, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    await ended(d);
  });

  it('ends on the next request after a PIN change', async () => {
    const { d, staffId } = await signedIn();
    await f.setPin(staffId, '135790');
    await run(f.db, 'UPDATE scan_staff SET pin_set_at = ? WHERE id = ?', [
      f.kit.clock.now(),
      staffId,
    ]);
    await ended(d);
  });

  it('ends on the next request after an admin reset of the PIN', async () => {
    const { d, staffId } = await signedIn();
    await run(
      f.db,
      'UPDATE scan_staff SET badge_pin_hash = NULL, badge_pin_set_at = NULL, auth_bump = auth_bump + 1 WHERE id = ?',
      [staffId],
    );
    await ended(d);
  });

  it('keeps the binding across an unrelated settings write', async () => {
    const { d, staffId } = await signedIn();
    await f.setting('brand.name', 'Other');
    expect((await f.session(d)).status).toBe(200);
    expect((await f.bound(d)).staff_id).toBe(staffId);
  });
});
