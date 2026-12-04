import { makePass, makeScanStaff } from '../../../test/helpers/index.ts';
import { grant } from './authority.ts';
import { db } from './authority-ext-fixtures.ts';
import { HOLDER_BADGE_PIN_PURPOSE } from './authority-pin.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { first, run } from './db.ts';
import { sha256Hex } from './ids.ts';

export const PIN = { badge_pin_hash: 'h', badge_pin_set_at: 5, badge_pin_mac_version: 1 };

export async function setup(label: string) {
  const x = await setupGrant(label);
  const { f, org, user, template } = x.s;
  const pass = await makePass(f, {
    orgId: org.id,
    template: template.resolved,
    ownerUserId: user.id,
  });
  const staff = await makeScanStaff(f, { orgId: org.id, role: 'door' });
  const link = (staffId: string, passId: string, mode = 'live') =>
    run(
      db,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, 1)`,
      [f.ids.id(), org.id, staffId, passId, mode],
    );
  const hash = await sha256Hex(x.s.session.cookieValue);
  const g = (passId: string, purpose: string = HOLDER_BADGE_PIN_PURPOSE) =>
    grant(x.route, {
      purpose,
      principal: {
        kind: 'holder',
        passId,
        proof: { via: 'session', userId: user.id, sessionIdHash: hash },
      },
    });
  const hashOf = async (id: string) =>
    (
      await first<{ h: string | null }>(
        db,
        'SELECT badge_pin_hash AS h FROM scan_staff WHERE id = ?',
        [id],
      )
    )?.h;
  /** Tries the PIN write for `id` under a grant on `passId` and returns the stored hash. */
  const write = async (passId: string, id: string) => {
    const grantIn = g(passId);
    grantIn.update('scan_staff', { set: PIN, where: { id } });
    await grantIn.commit();
    return hashOf(id);
  };
  return { x, pass, staff, link, g, hashOf, write, f, org, template, user };
}
