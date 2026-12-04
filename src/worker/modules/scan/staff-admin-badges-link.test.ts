import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { grantScanMembership, ORIGIN, setPass } from './test-kit.ts';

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
  Object.assign(b.kit.env, { EMAIL: mailer(async () => undefined) });
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  staffId = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'manager' })).id;
  boss = `boss-${b.kit.org.id}@org.test`;
  adminId = (await makeUser(b.kit.fx, { primaryEmail: boss })).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, adminId);
});

function mailer(before: () => Promise<void>) {
  return {
    send: async (m: Mail) => {
      await before();
      mail.push({ to: m.to, subject: m.subject });
      return { messageId: `m-${mail.length}` };
    },
  } as unknown as AppEnv['EMAIL'];
}

const now = () => b.kit.clock.now();
const session = (userId = adminId, mode?: Mode) =>
  fake.session({ userId, roles: ['user'], authTime: now(), ...(mode ? { mode } : {}) });
const call = (
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
  options: { orgId?: string; env?: AppEnv } = {},
) =>
  app.request(
    `${ORIGIN}/api/v1/scan-staff/${path}${path.includes('?') ? '&' : '?'}orgId=${options.orgId ?? b.kit.org.id}`,
    {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    options.env ?? b.kit.env,
  );
const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const link = (passId: string, acceptedTags?: string[], options: { env?: AppEnv } = {}) =>
  call(
    'POST',
    `${staffId}/badges`,
    session(),
    { passId, ...(acceptedTags ? { acceptedTags } : {}) },
    options,
  );
const linkCount = () => b.countOf('scan_staff_badges', 'staff_id = ?', [staffId]);
const acceptedOf = async (badgeId: string) =>
  (
    await all<{ binding_id: string }>(
      b.db,
      'SELECT binding_id FROM scan_staff_badge_tags WHERE badge_id = ? ORDER BY binding_id',
      [badgeId],
    )
  ).map((r) => r.binding_id);

let tagSeq = 0;
/** Binds a Basic tag to the pass (or, with `userId`, to the pass's owner); returns the binding id. */
async function bindTag(
  passId: string,
  options: { userId?: string; orgId?: string; mode?: Mode } = {},
): Promise<string> {
  tagSeq += 1;
  const orgId = options.orgId ?? b.kit.org.id;
  const ref = `${tagSeq.toString(16).padStart(8, '0')}${orgId.replace(/[^0-9a-f]/g, '')}`
    .padEnd(64, 'b')
    .slice(0, 64);
  const tagId = `tg-${ref.slice(0, 20)}`;
  await run(
    b.db,
    `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at)
     VALUES (?, ?, ?, ?, 'uid', ?, ?)`,
    [tagId, orgId, options.mode ?? 'live', ref, ref.slice(0, 4).toUpperCase(), now()],
  );
  const id = `tb-${ref.slice(0, 20)}`;
  await run(
    b.db,
    `INSERT INTO tag_bindings (id, tag_id, scope, pass_id, user_id, source, bound_at, bound_by_type, bound_by,
       holder_generation, holder_owner)
     VALUES (?, ?, ?, ?, ?, 'admin', ?, 'user', ?, 0, ?)`,
    [
      id,
      tagId,
      options.userId ? 'user' : 'pass',
      passId,
      options.userId ?? null,
      now(),
      adminId,
      options.userId ?? null,
    ],
  );
  return id;
}

/**
 * The env with a DB whose first batch that writes a badge link runs `between` first: the pre-check has
 * passed, so only the checks inside the grant can refuse what changed.
 */
function racing(between: () => Promise<void>): AppEnv {
  const real = b.kit.env.DB;
  let sql: string[] = [];
  let fired = false;
  const DB = new Proxy(real, {
    get(target, key) {
      if (key === 'prepare')
        return (query: string) => {
          sql.push(query);
          return target.prepare(query);
        };
      if (key === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          const hit = !fired && sql.some((q) => q.includes('INSERT INTO scan_staff_badges'));
          sql = [];
          if (hit) {
            fired = true;
            await between();
          }
          return target.batch(statements);
        };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { ...b.kit.env, DB };
}

describe('BL7 M1: the link fence', () => {
  it('the grant refuses a tag bound after the pre-check, writing no link and no tag rows', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const t1 = await bindTag(passId);
    const env = racing(async () => {
      await bindTag(passId);
    });
    const res = await link(passId, [t1], { env });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('BADGE_TAGS_CHANGED');
    expect(await linkCount()).toBe(0);
    expect(await b.countOf('scan_staff_badge_tags', 'binding_id = ?', [t1])).toBe(0);
    expect(mail).toEqual([]);
  });

  it('the grant refuses a pass voided after the pre-check (L1)', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const env = racing(async () => {
      await setPass(b.kit, passId, "status = 'voided'", []);
    });
    const res = await link(passId, [], { env });
    expect(res.status).toBe(409);
    expect(await linkCount()).toBe(0);
  });

  it("takes in the owner's person tags with the pass's own, and records exactly those", async () => {
    const owner = await makeUser(b.kit.fx);
    const passId = (await b.pass({ holderEmail: owner.primaryEmail })).id;
    const passTag = await bindTag(passId);
    const personTag = await bindTag(passId, { userId: owner.id });
    const preview = await call('GET', `${staffId}/badges/preview?passId=${passId}`, session());
    const shown = (await preview.json()) as { tags: { id: string }[] };
    expect(shown.tags.map((t) => t.id).sort()).toEqual([passTag, personTag].sort());

    expect(await code(await link(passId, [passTag]))).toBe('BADGE_TAGS_CHANGED');
    const ok = await link(passId, [personTag, passTag]);
    expect(ok.status).toBe(201);
    const { id } = (await ok.json()) as { id: string };
    expect(await acceptedOf(id)).toEqual([passTag, personTag].sort());
  });

  it('refuses an empty accept list while tags exist, and a foreign binding id', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const t1 = await bindTag(passId);
    expect(await code(await link(passId, []))).toBe('BADGE_TAGS_CHANGED');
    const foreignPass = (await b.foreignPass()).id;
    const foreign = await bindTag(foreignPass, { orgId: b.foreignOrg.id });
    const res = await link(passId, [t1, foreign]);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('BADGE_TAGS_CHANGED');
    expect(await linkCount()).toBe(0);
  });

  it('takes a repeated id once', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const t1 = await bindTag(passId);
    const res = await link(passId, [t1, t1]);
    expect(res.status).toBe(201);
    expect(await acceptedOf(((await res.json()) as { id: string }).id)).toEqual([t1]);
  });

  it('a tag bound between unlink and re-link must be accepted again', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const t1 = await bindTag(passId);
    const first = (await (await link(passId, [t1])).json()) as { id: string };
    expect((await call('DELETE', `${staffId}/badges/${first.id}`, session())).status).toBe(200);
    const t2 = await bindTag(passId);
    expect(await code(await link(passId, [t1]))).toBe('BADGE_TAGS_CHANGED');
    const again = await link(passId, [t1, t2]);
    expect(again.status).toBe(201);
    expect(await acceptedOf(((await again.json()) as { id: string }).id)).toEqual([t1, t2].sort());
  });
});

describe('BL7 M1: preview, visibility and notices', () => {
  it('preview needs org:manage in the staff member’s org', async () => {
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const operator = (await makeUser(b.kit.fx)).id;
    await grantScanMembership(b.kit.fx, b.kit.org.id, operator, ['pass_operator']);
    const path = `${staffId}/badges/preview?passId=${passId}`;
    expect((await call('GET', path, session(operator))).status).toBe(403);

    const foreign = await b.foreignStaff();
    const foreignPass = (await b.foreignPass()).id;
    const across = await call(
      'GET',
      `${foreign.id}/badges/preview?passId=${foreignPass}`,
      session(),
      undefined,
      { orgId: b.foreignOrg.id },
    );
    expect(across.status).toBe(403);
    const theirPass = await call(
      'GET',
      `${staffId}/badges/preview?passId=${foreignPass}`,
      session(),
    );
    expect(await code(theirPass)).toBe('PASS_NOT_FOUND');
  });

  it('a voided pass and a pass in the other mode are not found (L1)', async () => {
    const voided = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    await setPass(b.kit, voided, "status = 'voided'", []);
    expect(await code(await link(voided, []))).toBe('PASS_NOT_FOUND');
    const preview = await call('GET', `${staffId}/badges/preview?passId=${voided}`, session());
    expect(await code(preview)).toBe('PASS_NOT_FOUND');
    const test = (await b.pass({ mode: 'test' })).id;
    expect(await code(await link(test, []))).toBe('PASS_NOT_FOUND');
    expect(await linkCount()).toBe(0);
  });

  it('a mail failure neither fails nor hides the link (L2)', async () => {
    Object.assign(b.kit.env, {
      EMAIL: mailer(async () => {
        throw new Error('mail down');
      }),
    });
    const passId = (await b.pass({ holderEmail: 'holder@org.test' })).id;
    const res = await link(passId, []);
    expect(res.status).toBe(201);
    expect(await linkCount()).toBe(1);
  });

  it('a test-mode link mails nobody real: the notices go to the test inbox (L3)', async () => {
    const jobs: { kind: string; passId?: string }[] = [];
    b.kit.env.JOBS = {
      send: async (job: { kind: string; passId?: string }) => void jobs.push(job),
    } as unknown as AppEnv['JOBS'];
    const passId = (await b.pass({ mode: 'test', holderEmail: 'holder@org.test' })).id;
    const res = await call('POST', `${staffId}/badges`, session(adminId, 'test'), {
      passId,
      acceptedTags: [],
    });
    expect(res.status).toBe(201);
    expect(mail).toHaveLength(0);
    expect(
      jobs.filter((j) => j.kind === 'badge.notice_test' && j.passId === passId).length,
    ).toBeGreaterThan(0);
  });

  it('a test-mode link ignores the Live PIN: it gets a code and an invite (L3)', async () => {
    const jobs: { kind: string; notice?: { kind: string } }[] = [];
    b.kit.env.JOBS = {
      send: async (job: { kind: string }) => void jobs.push(job),
    } as unknown as AppEnv['JOBS'];
    await b.kit.env.DB.prepare(
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 1, badge_pin_mac_version = 1 WHERE id = ?',
    )
      .bind('h', staffId)
      .run();
    const passId = (await b.pass({ mode: 'test', holderEmail: 'holder@org.test' })).id;
    const res = await call('POST', `${staffId}/badges`, session(adminId, 'test'), {
      passId,
      acceptedTags: [],
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { setupCode: string | null }).setupCode).toBeTruthy();
    expect(jobs.some((j) => j.notice?.kind === 'invite')).toBe(true);
  });
});
