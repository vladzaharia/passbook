import { makePass, makeSession, makeTemplate, makeUser } from '../../../../test/helpers/index.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import type { TestHarness } from '../auth/test-support.ts';
import { captureMail, setupFirstSet } from '../me/first-set-test-fixtures.ts';
import { hashBadgePin } from './staff-pin-hash.ts';
import { grantScanMembership } from './test-kit.ts';

export type Mode = 'live' | 'test';
export const HOLDER = 'holder@org.test';
const ADMIN = 'boss@org.test';

/**
 * A person with one Live badge on a pass the holder owns, one org admin, and the mail binding captured.
 * Every call goes through the real app, so each notice is the one a route sends.
 */
export async function noticeScene(h: TestHarness) {
  const mail = captureMail(h);
  const s = await setupFirstSet(h, { code: false });
  // The database is shared by the tests of a file, and an email is unique.
  const adminEmail = `${s.f.ids.id()}.${ADMIN}`;
  const adminUser = await makeUser(s.f, { primaryEmail: adminEmail });
  await grantScanMembership(s.f, s.org.id, adminUser.id);
  const admin = await makeSession(s.f, { userId: adminUser.id, authTime: h.clock.now() });
  const adminCall = (mode: Mode, method: string, sub: string, body?: unknown) =>
    h.call(`/api/v1/scan-staff/${s.staff.id}/${sub}?orgId=${s.org.id}`, {
      method,
      headers: {
        ...admin.headers,
        ...(mode === 'test' ? { 'x-passbook-mode': 'test' } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  /** A pass the holder owns, not yet a badge. */
  const freshPass = (mode: Mode = 'live') =>
    makePass(s.f, {
      orgId: s.org.id,
      template: makeTemplate({ id: `tpl-${mode}-${s.f.ids.id()}` }).resolved,
      ownerUserId: s.user.id,
      mode,
      holderEmail: HOLDER,
    });
  const link = async (mode: Mode = 'live') => {
    const pass = await freshPass(mode);
    mail.length = 0;
    const res = await adminCall(mode, 'POST', 'badges', { passId: pass.id, acceptedTags: [] });
    return { res, pass, body: (await res.json()) as { id: string; setupCode: string | null } };
  };
  const seedPin = async (pin: string) =>
    run(
      h.env.DB,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_mac_version = ?, badge_pin_set_at = ? WHERE id = ?',
      [await hashBadgePin(h.env, s.staff.id, pin), macKeyVersion(h.env), h.clock.now(), s.staff.id],
    );
  /** Who got what, as `to | subject`, sorted. */
  const sent = () => mail.map((m) => `${m.to} | ${m.subject}`).sort();
  const subjects = (to: string) => mail.filter((m) => m.to === to).map((m) => m.subject);
  return { s, mail, adminEmail, admin, adminCall, freshPass, link, seedPin, sent, subjects };
}
