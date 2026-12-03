import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { lookupHashOf } from '../passes/scan-code.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

type Mail = { to: string; subject: string };

let b: BadgeKit;
let fake: ReturnType<typeof fakeAuth>;
let app: ReturnType<typeof createApp>;
let mail: Mail[];
let staffId: string;
let adminId: string;
let boss: string;

beforeEach(async () => {
  b = await badgeKit();
  mail = [];
  Object.assign(b.kit.env, {
    EMAIL: {
      send: async (m: Mail) => {
        mail.push({ to: m.to, subject: m.subject });
        return { messageId: `m-${mail.length}` };
      },
    } as unknown as AppEnv['EMAIL'],
  });
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  staffId = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'manager' })).id;
  boss = `boss-${b.kit.org.id}@org.test`;
  adminId = (await makeUser(b.kit.fx, { primaryEmail: boss })).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, adminId);
});

const now = () => b.kit.clock.now();
const session = (userId = adminId, authTime: number | null = now()) =>
  fake.session({ userId, roles: ['user'], authTime });
const call = (
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
  orgId = b.kit.org.id,
) =>
  app.request(
    `${ORIGIN}/api/v1/scan-staff/${path}${path.includes('?') ? '&' : '?'}orgId=${orgId}`,
    {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    b.kit.env,
  );
const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
let tagSeq = 0;
/** Binds a Basic tag to the pass, as an admin would; returns the binding id. */
async function bindTag(passId: string): Promise<string> {
  tagSeq += 1;
  const ref = `${tagSeq.toString(16).padStart(8, '0')}${b.kit.org.id.replace(/[^0-9a-f]/g, '')}`
    .padEnd(64, 'a')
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
    `INSERT INTO tag_bindings (id, tag_id, scope, pass_id, source, bound_at, bound_by_type, bound_by, holder_generation)
     VALUES (?, ?, 'pass', ?, 'admin', ?, 'user', ?, 0)`,
    [id, tagId, passId, now(), adminId],
  );
  return id;
}
const auditRows = (action: string) =>
  b.countOf('audit_log', 'action = ? AND target_id = ?', [action, staffId]);

describe('link, unlink and reset need org:manage and a fresh step-up', () => {
  it('links, then unlinks, each audited old and new in its own batch, and ends the staff sign-in', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const before = await b.epoch(staffId);
    const linked = await call('POST', `${staffId}/badges`, session(), { passId });
    expect(linked.status).toBe(201);
    const badge = (await linked.json()) as { id: string; passId: string; endedAt: null };
    expect(badge).toMatchObject({ passId, staffId, endedAt: null, mode: 'live' });
    expect(await b.epoch(staffId)).toBeGreaterThan(before);
    const audit = await first<{ detail: string }>(
      b.db,
      "SELECT detail FROM audit_log WHERE action = 'scan_staff.badge_link' AND target_id = ?",
      [staffId],
    );
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({ old: null, new: 'active', passId });
    expect(mail.map((m) => m.to).sort()).toEqual(expect.arrayContaining(['holder@org.test', boss]));

    const listed = await call('GET', `${staffId}/badges`, session());
    expect(((await listed.json()) as { items: unknown[] }).items).toHaveLength(1);

    const mid = await b.epoch(staffId);
    mail.length = 0;
    const ended = await call('DELETE', `${staffId}/badges/${badge.id}`, session());
    expect(ended.status).toBe(200);
    expect(await ended.json()).toMatchObject({ endCause: 'unlinked' });
    expect(await b.epoch(staffId)).toBeGreaterThan(mid);
    expect(await auditRows('scan_staff.badge_unlink')).toBe(1);
    expect(mail.some((m) => m.to === 'holder@org.test')).toBe(true);
    expect((await call('DELETE', `${staffId}/badges/${badge.id}`, session())).status).toBe(404);
  });

  it('refuses a stale sign-in, a pass operator and an API key, writing nothing', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const stale = session(adminId, now() - (STEP_UP_SECONDS + 60) * 1000);
    const res = await call('POST', `${staffId}/badges`, stale, { passId });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('STEP_UP_REQUIRED');

    const operator = (await makeUser(b.kit.fx)).id;
    await grantScanMembership(b.kit.fx, b.kit.org.id, operator, ['pass_operator']);
    for (const [method, path, body] of [
      ['POST', `${staffId}/badges`, { passId }],
      ['POST', `${staffId}/badge-pin/reset`, {}],
    ] as const)
      expect((await call(method, path, session(operator), body)).status).toBe(403);

    const key = fake.apiKey({ orgId: b.kit.org.id, scopes: ['org:write'] });
    const keyed = await call('POST', `${staffId}/badges`, key, { passId });
    expect(keyed.status).toBe(401);
    expect((await call('POST', `${staffId}/badge-pin/reset`, key)).status).toBe(401);
    expect(await b.countOf('scan_staff_badges', 'staff_id = ?', [staffId])).toBe(0);
    expect(mail).toEqual([]);
  });

  it('refuses another org before reading its staff, and a foreign pass as not found', async () => {
    const foreign = await b.foreignStaff();
    const res = await call(
      'POST',
      `${foreign.id}/badges`,
      session(),
      { passId: (await b.foreignPass()).id },
      b.foreignOrg.id,
    );
    expect(res.status).toBe(403);
    expect(await b.countOf('scan_staff_badges', 'staff_id = ?', [foreign.id])).toBe(0);
    const wrongOrg = await call('GET', `${foreign.id}/badges`, session());
    expect(await code(wrongOrg)).toBe('SCAN_STAFF_NOT_FOUND');
    const foreignPass = (await b.foreignPass()).id;
    const linked = await call('POST', `${staffId}/badges`, session(), { passId: foreignPass });
    expect(await code(linked)).toBe('PASS_NOT_FOUND');
  });

  it('refuses a second link of one pass and an ambiguous member number', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    expect((await call('POST', `${staffId}/badges`, session(), { passId })).status).toBe(201);
    const other = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'desk' })).id;
    const again = await call('POST', `${other}/badges`, session(), { passId });
    expect(again.status).toBe(409);
    expect(await code(again)).toBe('BADGE_PASS_LINKED');

    const member = `M-${b.kit.org.id}`;
    const [p1, p2, p3] = [
      (await b.pass({ holderEmail: 'holder@org.test' })).id,
      (await b.pass({ holderEmail: 'holder@org.test' })).id,
      (await b.pass({ holderEmail: 'holder@org.test' })).id,
    ];
    await run(b.db, 'UPDATE passes SET lookup_hash = ? WHERE id IN (?, ?)', [
      await lookupHashOf(member),
      p1,
      p2,
    ]);
    const ambiguous = await call('POST', `${other}/badges`, session(), {
      templateId: b.templateId,
      memberId: member,
    });
    expect(ambiguous.status).toBe(409);
    expect(await code(ambiguous)).toBe('BADGE_PASS_AMBIGUOUS');
    await run(b.db, 'UPDATE passes SET lookup_hash = ? WHERE id = ?', [
      await lookupHashOf(`${member}-1`),
      p3,
    ]);
    const body = { templateId: b.templateId, memberId: `${member}-1` };
    const one = await call('POST', `${other}/badges`, session(), body);
    expect(one.status).toBe(201);
    expect(await one.json()).toMatchObject({ passId: p3 });
  });

  it('links only with the exact tag set the preview showed', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const t1 = await bindTag(passId);
    const preview = await call('GET', `${staffId}/badges/preview?passId=${passId}`, session());
    expect(preview.status).toBe(200);
    const shown = (await preview.json()) as { passId: string; tags: { id: string }[] };
    expect(shown).toMatchObject({ passId, tags: [{ id: t1, tier: 'basic' }] });

    const missing = await call('POST', `${staffId}/badges`, session(), { passId });
    expect(missing.status).toBe(409);
    expect(await code(missing)).toBe('BADGE_TAGS_CHANGED');

    const later = await bindTag(passId);
    const stale = await call('POST', `${staffId}/badges`, session(), {
      passId,
      acceptedTags: [t1],
    });
    expect(stale.status).toBe(409);
    expect(await code(stale)).toBe('BADGE_TAGS_CHANGED');
    expect(await b.countOf('scan_staff_badges', 'staff_id = ?', [staffId])).toBe(0);

    const ok = await call('POST', `${staffId}/badges`, session(), {
      passId,
      acceptedTags: [later, t1],
    });
    expect(ok.status).toBe(201);
    const badge = (await ok.json()) as { id: string; tags: { id: string }[] };
    expect(badge.tags.map((t) => t.id).sort()).toEqual([t1, later].sort());
    const read = await call('GET', `${staffId}/badges/${badge.id}`, session());
    expect(((await read.json()) as { tags: unknown[] }).tags).toHaveLength(2);
  });

  it('unlinks with scanning:manage and no step-up; a pass operator is refused', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const linked = await call('POST', `${staffId}/badges`, session(), { passId });
    const { id } = (await linked.json()) as { id: string };
    const operator = (await makeUser(b.kit.fx)).id;
    await grantScanMembership(b.kit.fx, b.kit.org.id, operator, ['pass_operator']);
    expect((await call('DELETE', `${staffId}/badges/${id}`, session(operator))).status).toBe(403);
    const stale = session(adminId, now() - (STEP_UP_SECONDS + 60) * 1000);
    const ended = await call('DELETE', `${staffId}/badges/${id}`, stale);
    expect(ended.status).toBe(200);
    expect(await ended.json()).toMatchObject({ endCause: 'unlinked' });
  });

  it('resets the personal badge PIN once, audited, ending sign-ins and showing no PIN material', async () => {
    await run(
      b.db,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = ?, badge_pin_mac_version = 1 WHERE id = ?',
      ['h', now(), staffId],
    );
    const before = await b.epoch(staffId);
    const res = await call('POST', `${staffId}/badge-pin/reset`, session(), {});
    expect(await res.json()).toEqual({ badgePinSet: false });
    expect(await b.epoch(staffId)).toBeGreaterThan(before);
    expect(await auditRows('scan_staff.badge_pin_reset')).toBe(1);
    expect(mail.some((m) => m.to === boss)).toBe(true);
    await call('POST', `${staffId}/badge-pin/reset`, session());
    expect(await auditRows('scan_staff.badge_pin_reset')).toBe(1);
    const list = await (await call('GET', `${staffId}/badges?includeEnded=true`, session())).text();
    expect(list).not.toMatch(/badge_pin|pinHash|"h"/);
  });
});
