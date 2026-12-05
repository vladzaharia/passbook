import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixtures,
  makeOrg,
  makePass,
  makeScanStaff,
  makeSession,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { purgeExpired } from '../auth/repo.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { setupCodeMac } from '../scan/badge-setup.ts';
import { grantScanMembership } from '../scan/test-kit.ts';

let h: TestHarness;
let mail: { to: string }[];
beforeEach(async () => {
  h = await harness();
  mail = [];
  Object.assign(h.env, {
    EMAIL: {
      send: async (m: { to: string }) => {
        mail.push(m);
        return { messageId: `m-${mail.length}` };
      },
    } as unknown as AppEnv['EMAIL'],
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  h.restore();
});

const GOOD = '7KCM-4XHF';
const WRONG = '2CFH-JKMP';
const NEW_PIN = '482913';
const OTHER_PIN = '715204';
const DAY = 24 * 60 * 60_000;

async function setup(mode: 'live' | 'test' = 'live') {
  const f = fixtures(h.env, h.clock);
  const user = await makeUser(f);
  const session = await makeSession(f, { userId: user.id });
  const org = await makeOrg(f, { name: 'Acme' });
  const staff = await makeScanStaff(f, { orgId: org.id, role: 'door', pin: '358142' });
  const pass = await makePass(f, {
    orgId: org.id,
    template: makeTemplate({ id: `tpl-${f.ids.id()}` }).resolved,
    ownerUserId: user.id,
    mode,
    holderEmail: 'holder@org.test',
  });
  const badgeId = f.ids.id();
  const issuedAt = h.clock.now() - 1000;
  const { hash, macVersion } = await setupCodeMac(h.env, {
    orgId: org.id,
    badgeId,
    issuedAt,
    code: GOOD,
  });
  await run(
    h.env.DB,
    `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at,
       setup_code_hash, setup_mac_version, setup_issued_at, setup_expires_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
    [
      badgeId,
      org.id,
      staff.id,
      pass.id,
      mode,
      h.clock.now(),
      hash,
      macVersion,
      issuedAt,
      issuedAt + 7 * DAY,
    ],
  );
  return { f, user, session, org, staff, badgeId };
}

const send = (method: string, path: string, headers: Record<string, string>, body: unknown) =>
  h.call(`/api/v1/me/badges/${path}`, {
    method,
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const userRows = (id: string) =>
  all<{ count: number }>(h.env.DB, 'SELECT count FROM counters WHERE key = ?', [
    `scan:bpin-user:${id}`,
  ]);
const rows = (like: string) =>
  all<{ key: string; count: number }>(
    h.env.DB,
    'SELECT key, count FROM counters WHERE key LIKE ?',
    [like],
  );

describe('review fixes', () => {
  it('a locked code stays locked through the daily cleanup, and its counter goes after expiry', async () => {
    const { f, user, session, staff, org, badgeId } = await setup();
    const url = `${staff.id}/pin`;
    for (let i = 0; i < 5; i++) {
      const miss = await send('PUT', url, session.headers, {
        badgeId,
        setupCode: WRONG,
        pin: NEW_PIN,
      });
      expect(miss.status).toBe(403);
    }
    h.clock.advance(3 * DAY);
    await purgeExpired(h.env.DB, h.clock.now());
    const later = await makeSession(f, { userId: user.id });
    const res = await send('PUT', url, later.headers, {
      badgeId,
      setupCode: GOOD,
      pin: NEW_PIN,
    });
    expect(res.status).toBe(429);
    expect(await rows(`scan:bsetup:${org.id}:%`)).toHaveLength(1);
    h.clock.advance(6 * DAY);
    await purgeExpired(h.env.DB, h.clock.now());
    expect(await rows(`scan:bsetup:${org.id}:%`)).toEqual([]);
  });

  it('a right PIN on a change leaves the per-user count where it was', async () => {
    const { session, staff, user, badgeId } = await setup();
    const url = `${staff.id}/pin`;
    await send('PUT', url, session.headers, { badgeId, setupCode: GOOD, pin: NEW_PIN });
    const before = (await userRows(user.id))[0]?.count;
    const res = await send('PUT', url, session.headers, { current: NEW_PIN, pin: OTHER_PIN });
    expect(res.status).toBe(200);
    expect((await userRows(user.id))[0]?.count).toBe((before ?? 0) + 1);
  });

  it('not me on a Test badge is audited with its mode and mails nobody', async () => {
    const { f, session, staff, org, badgeId } = await setup('test');
    const admin = await makeUser(f, { primaryEmail: 'boss@org.test' });
    await grantScanMembership(f, org.id, admin.id);
    const res = await send('POST', `${staff.id}/not-me`, session.headers, { badgeId });
    expect(res.status).toBe(200);
    expect(mail).toHaveLength(0);
    const audit = await all<{ detail: string }>(
      h.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scan_staff.badge_pin_not_me' AND org_id = ?",
      [org.id],
    );
    expect(JSON.parse(audit[0]?.detail ?? '{}')).toMatchObject({ badgeId, mode: 'test' });
  });

  it('a refused first set logs one warn with ids and a reason, never the code or PIN', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
      lines.push(a.map(String).join(' '));
    });
    const { session, staff, user, badgeId } = await setup();
    await send('PUT', `${staff.id}/pin`, session.headers, {
      badgeId,
      setupCode: WRONG,
      pin: NEW_PIN,
    });
    const mine = lines.filter((l) => l.includes('scan.badge_setup.refused'));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toContain('mismatch');
    expect(mine[0]).toContain(user.id);
    expect(mine[0]).toContain(badgeId);
    for (const secret of [WRONG, 'CFHJKMP', NEW_PIN, 'holder@org.test'])
      expect(mine[0]).not.toContain(secret);
  });
});
