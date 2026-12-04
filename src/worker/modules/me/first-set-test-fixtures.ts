import {
  fixtures,
  makeOrg,
  makePass,
  makeScanStaff,
  makeSession,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import type { TestHarness } from '../auth/test-support.ts';
import { setupCodeMac } from '../scan/badge-setup.ts';

export const STAFF_PIN = '358142';
export const NEW_PIN = '482913';
export const GOOD = '7KCM-4XHF';
export const WRONG = '2CFH-JKMP';
export const DAY = 24 * 60 * 60_000;

/** Captures holder and admin mail sent through the app. */
export function captureMail(h: TestHarness) {
  const mail: { to: string; subject: string; text: string }[] = [];
  Object.assign(h.env, {
    EMAIL: {
      send: async (m: { to: string; subject: string; text: string }) => {
        mail.push(m);
        return { messageId: `m-${mail.length}` };
      },
    } as unknown as AppEnv['EMAIL'],
  });
  return mail;
}

/** A staff member, a badge on a pass the session user owns, and (by default) a live setup code. */
export async function setupFirstSet(
  h: TestHarness,
  opts: { code?: boolean; mode?: 'live' | 'test'; authTime?: number } = {},
) {
  const f = fixtures(h.env, h.clock);
  const user = await makeUser(f);
  const session = await makeSession(f, { userId: user.id, authTime: opts.authTime });
  const org = await makeOrg(f, { name: 'Acme' });
  const staff = await makeScanStaff(f, { orgId: org.id, role: 'door', pin: STAFF_PIN });
  const link = async (mode: 'live' | 'test', owner = user.id) => {
    const pass = await makePass(f, {
      orgId: org.id,
      template: makeTemplate({ id: `tpl-${mode}-${f.ids.id()}` }).resolved,
      ownerUserId: owner,
      mode,
      holderEmail: 'holder@org.test',
    });
    const id = f.ids.id();
    await run(
      h.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      [id, org.id, staff.id, pass.id, mode, h.clock.now()],
    );
    return { id, passId: pass.id };
  };
  const issue = async (badgeId: string, code = GOOD, ttl = 7 * DAY) => {
    const issuedAt = h.clock.now() - 1000;
    const { hash, macVersion } = await setupCodeMac(h.env, {
      orgId: org.id,
      badgeId,
      issuedAt,
      code,
    });
    await run(
      h.env.DB,
      `UPDATE scan_staff_badges SET setup_code_hash = ?, setup_mac_version = ?, setup_issued_at = ?,
         setup_expires_at = ? WHERE id = ?`,
      [hash, macVersion, issuedAt, issuedAt + ttl, badgeId],
    );
    return issuedAt;
  };
  const main = await link(opts.mode ?? 'live');
  if (opts.code !== false) await issue(main.id);
  return { f, user, session, org, staff, badgeId: main.id, passId: main.passId, link, issue };
}

export const putPin = (
  h: TestHarness,
  staffId: string,
  headers: Record<string, string>,
  body: unknown,
) =>
  h.call(`/api/v1/me/badges/${staffId}/pin`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
export const firstBody = (badgeId: string, setupCode = GOOD, pin = NEW_PIN) => ({
  badgeId,
  setupCode,
  pin,
});
export const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;

export const staffRow = (h: TestHarness, id: string) =>
  first<{ h: string | null; e: number; c: number | null }>(
    h.env.DB,
    'SELECT badge_pin_hash AS h, auth_epoch AS e, badge_pin_changed_at AS c FROM scan_staff WHERE id = ?',
    [id],
  );
export const counts = (h: TestHarness, userId: string, orgId: string) =>
  all<{ key: string; count: number; window_start: number }>(
    h.env.DB,
    'SELECT key, count, window_start FROM counters WHERE key LIKE ? OR key = ?',
    [`scan:bsetup:${orgId}:%`, `scan:bpin-user:${userId}`],
  );
export const codeCount = async (h: TestHarness, userId: string, orgId: string, badgeId: string) =>
  (await counts(h, userId, orgId)).find((r) => r.key.includes(`:${badgeId}:`))?.count;
export const userCount = async (h: TestHarness, userId: string, orgId: string) =>
  (await counts(h, userId, orgId)).find((r) => r.key === `scan:bpin-user:${userId}`)?.count;
export const pinAudit = (h: TestHarness, orgId: string) =>
  all<{ detail: string }>(
    h.env.DB,
    "SELECT detail FROM audit_log WHERE action = 'scan_staff.badge_pin_set' AND org_id = ?",
    [orgId],
  );
export const auditCount = async (h: TestHarness, orgId: string, action: string) =>
  (
    await all<{ id: string }>(
      h.env.DB,
      'SELECT id FROM audit_log WHERE action = ? AND org_id = ?',
      [action, orgId],
    )
  ).length;
