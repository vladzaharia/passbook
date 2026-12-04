import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, makeOrg, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { mailBadgeNotice } from './staff-badge-notice.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

let b: BadgeKit;
let fake: ReturnType<typeof fakeAuth>;
let app: ReturnType<typeof createApp>;
let mail: string[];
let staffId: string;
let adminId: string;

beforeEach(async () => {
  b = await badgeKit();
  mail = [];
  const send = async (m: { to: string }) => {
    mail.push(m.to);
    return { messageId: `m-${mail.length}` };
  };
  Object.assign(b.kit.env, { EMAIL: { send } as unknown as AppEnv['EMAIL'] });
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  staffId = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'manager' })).id;
  adminId = (await makeUser(b.kit.fx, { primaryEmail: `boss-${b.kit.org.id}@org.test` })).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, adminId);
});

const now = () => b.kit.clock.now();
const session = (mode?: Mode) =>
  fake.session({ userId: adminId, roles: ['user'], authTime: now(), ...(mode ? { mode } : {}) });
const call = (method: string, path: string, mode?: Mode, body?: unknown) =>
  app.request(
    `${ORIGIN}/api/v1/scan-staff/${staffId}/${path}${path.includes('?') ? '&' : '?'}orgId=${b.kit.org.id}`,
    {
      method,
      headers: { ...session(mode), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    b.kit.env,
  );

let tagSeq = 0;
/** Binds a Basic tag to the pass; returns the binding id. */
async function bindTag(passId: string): Promise<string> {
  tagSeq += 1;
  const ref = `${tagSeq.toString(16).padStart(8, '0')}${b.kit.org.id.replace(/[^0-9a-f]/g, '')}`
    .padEnd(64, 'c')
    .slice(0, 64);
  const tagId = `tg-${ref.slice(0, 20)}`;
  await run(
    b.db,
    `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at)
     VALUES (?, ?, 'live', ?, 'uid', ?, ?)`,
    [tagId, b.kit.org.id, ref, ref.slice(0, 4).toUpperCase(), now()],
  );
  const id = `tb-${ref.slice(0, 20)}`;
  await run(
    b.db,
    `INSERT INTO tag_bindings (id, tag_id, scope, pass_id, user_id, source, bound_at, bound_by_type, bound_by,
       holder_generation, holder_owner)
     VALUES (?, ?, 'pass', ?, NULL, 'admin', ?, 'user', ?, 0, NULL)`,
    [id, tagId, passId, now(), adminId],
  );
  return id;
}

const tagIds = (body: unknown) =>
  ((body as { tags?: { id: string }[] }).tags ?? []).map((t) => t.id);

describe('BL7 re-check: what a link reads back and who a PIN reset tells', () => {
  it('get and list show the tags the link accepted, not a tag bound later (R1)', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const t1 = await bindTag(passId);
    const linked = await call('POST', 'badges', undefined, { passId, acceptedTags: [t1] });
    expect(linked.status).toBe(201);
    const { id } = (await linked.json()) as { id: string };
    const later = await bindTag(passId);

    expect(tagIds(await (await call('GET', `badges/${id}`)).json())).toEqual([t1]);
    const list = (await (await call('GET', 'badges')).json()) as { items: unknown[] };
    expect(list.items.map(tagIds)).toEqual([[t1]]);
    const preview = await (await call('GET', `badges/preview?passId=${passId}`)).json();
    expect(tagIds(preview).sort()).toEqual([t1, later].sort());
  });

  it('a PIN reset from Test mails the holders of Live links, never of Test links (R2)', async () => {
    const live = (await b.pass({ holderEmail: 'live@org.test' })).id;
    const test = (await b.pass({ mode: 'test', holderEmail: 'test@org.test' })).id;
    expect((await call('POST', 'badges', 'live', { passId: live, acceptedTags: [] })).status).toBe(
      201,
    );
    expect((await call('POST', 'badges', 'test', { passId: test, acceptedTags: [] })).status).toBe(
      201,
    );
    await run(
      b.db,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = ?, badge_pin_mac_version = 1 WHERE id = ?',
      ['h', now(), staffId],
    );
    mail = [];
    expect((await call('POST', 'badge-pin/reset', 'test', {})).status).toBe(200);
    expect(mail).toContain('live@org.test');
    expect(mail).not.toContain('test@org.test');
  });

  it('a developer org gets no badge mail, and the notice never throws (PX7)', async () => {
    const dev = (await makeOrg(b.kit.fx, { kind: 'developer' })).id;
    await grantScanMembership(b.kit.fx, dev, adminId);
    const notice = (orgId: string) =>
      mailBadgeNotice(b.kit.ctx, {
        orgId,
        mode: 'test',
        kind: 'linked',
        staffName: 'S',
        passIds: [],
      });
    await expect(notice(dev)).resolves.toBeUndefined();
    expect(mail).toEqual([]);
    await notice(b.kit.org.id);
    expect(mail).toContain(`boss-${b.kit.org.id}@org.test`);
  });
});
