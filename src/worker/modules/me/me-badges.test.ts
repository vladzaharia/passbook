import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  fixtures,
  makeOrg,
  makePass,
  makeScanStaff,
  makeSession,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

async function setup() {
  const f = fixtures(h.env, h.clock);
  const user = await makeUser(f);
  const session = await makeSession(f, { userId: user.id });
  const org = await makeOrg(f, { name: 'Acme' });
  const template = makeTemplate();
  const pass = (ownerUserId: string | null) =>
    makePass(f, { orgId: org.id, template: template.resolved, ownerUserId });
  const link = async (staffId: string, passId: string, ended = false) => {
    const id = f.ids.id();
    await run(
      h.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [id, org.id, staffId, passId, h.clock.now()],
    );
    if (ended)
      await run(
        h.env.DB,
        `UPDATE scan_staff_badges SET ended_at = ?, end_cause = 'unlinked' WHERE staff_id = ? AND pass_id = ?`,
        [h.clock.now() + 1, staffId, passId],
      );
    return id;
  };
  return { f, user, session, org, pass, link };
}

const mine = (headers: Record<string, string>) => h.call('/api/v1/me/badges', { headers });

describe('GET /me/badges', () => {
  it('lists the active badges on the holder passes, never PIN material', async () => {
    const { f, user, session, org, pass, link } = await setup();
    const staff = await makeScanStaff(f, { orgId: org.id, role: 'manager' });
    const own = await pass(user.id);
    const badgeId = await link(staff.id, own.id);
    const res = await mine(session.headers);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const body = await res.json();
    expect(body).toEqual({
      items: [
        {
          badgeId,
          staffId: staff.id,
          orgName: 'Acme',
          role: 'manager',
          passId: own.id,
          pinSet: false,
          active: true,
          mode: 'live',
          timeZone: 'America/Los_Angeles',
          onboarding: { next: 'pin', setupCodeExpiresAt: null, hasTag: false },
        },
      ],
    });
    expect(JSON.stringify(body)).not.toMatch(/hash|mac/i);
  });

  it('shows pinSet once a personal PIN exists', async () => {
    const { f, user, session, org, pass, link } = await setup();
    const staff = await makeScanStaff(f, { orgId: org.id, role: 'door' });
    await link(staff.id, (await pass(user.id)).id);
    await run(
      h.env.DB,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 1, badge_pin_mac_version = 1 WHERE id = ?',
      ['x', staff.id],
    );
    const body = (await (await mine(session.headers)).json()) as { items: { pinSet: boolean }[] };
    expect(body.items[0]?.pinSet).toBe(true);
  });

  it("carries the org's time zone", async () => {
    const { f, user, session, org, pass, link } = await setup();
    const staff = await makeScanStaff(f, { orgId: org.id, role: 'door' });
    await link(staff.id, (await pass(user.id)).id);
    await run(
      h.env.DB,
      `INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'org.timeZone', ?, NULL, 1)`,
      [`org:${org.id}`, JSON.stringify('Europe/London')],
    );
    const body = (await (await mine(session.headers)).json()) as { items: { timeZone: string }[] };
    expect(body.items[0]?.timeZone).toBe('Europe/London');
  });

  it("omits another user's pass, an ended link and an unlinked pass", async () => {
    const { f, user, session, org, pass, link } = await setup();
    const other = await makeUser(f);
    const staff = await makeScanStaff(f, { orgId: org.id, role: 'door' });
    const ended = await makeScanStaff(f, { orgId: org.id, role: 'door' });
    await link(staff.id, (await pass(other.id)).id);
    await link(ended.id, (await pass(user.id)).id, true);
    await pass(user.id);
    expect(await (await mine(session.headers)).json()).toEqual({ items: [] });
  });

  it('needs a holder session', async () => {
    await setup();
    expect((await h.call('/api/v1/me/badges', {})).status).toBe(401);
  });
});
