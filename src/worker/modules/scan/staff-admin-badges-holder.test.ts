import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { StaffBadgePreviewSchema } from '../../../shared/contracts/scan-badges.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { grantScanMembership, ORIGIN, setPass, startScanCredentialTransfer } from './test-kit.ts';

let b: BadgeKit;
let fake: ReturnType<typeof fakeAuth>;
let app: ReturnType<typeof createApp>;
let staffId: string;
let adminId: string;

beforeEach(async () => {
  b = await badgeKit();
  Object.assign(b.kit.env, {
    EMAIL: { send: async () => ({ messageId: 'm' }) } as unknown as AppEnv['EMAIL'],
  });
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  staffId = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'manager' })).id;
  adminId = (await makeUser(b.kit.fx, { primaryEmail: `boss-${b.kit.org.id}@org.test` })).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, adminId);
});

const session = () =>
  fake.session({ userId: adminId, roles: ['user'], authTime: b.kit.clock.now() });
const call = (method: string, path: string, body?: unknown, env: AppEnv = b.kit.env) =>
  app.request(
    `${ORIGIN}/api/v1/scan-staff/${staffId}/${path}${path.includes('?') ? '&' : '?'}orgId=${b.kit.org.id}`,
    {
      method,
      headers: { ...session(), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
const link = (passId: string, env?: AppEnv) =>
  call('POST', 'badges', { passId, acceptedTags: [] }, env);
const preview = async (passId: string) =>
  (await (await call('GET', `badges/preview?passId=${passId}`)).json()) as {
    holderEmailMasked?: string | null;
    holderMismatch?: boolean;
  };
const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const linkCount = () => b.countOf('scan_staff_badges', 'staff_id = ?', [staffId]);
const grantCount = () => b.countOf('authority_grants', '1 = 1', []);
const holderPass = async (holderEmail: string) => (await b.pass({ holderEmail })).id;

/** Stages a transfer on the pass without completing it, as a staged attach does. */
const stageTransfer = (passId: string) =>
  run(
    b.db,
    `INSERT INTO pass_credential_transfers
      (id, pass_id, org_id, mode, state, source_generation, source_version, source_revision, source_row_version,
       source_lifecycle_generation, source_link_generation, target_holder_email, target_owner_user_id,
       requested_by_type, requested_by_id, requested_at)
     SELECT ?, id, org_id, mode, 'pending', credential_generation, version, revision, row_version,
       lifecycle_generation, link_generation + 1, 'target@example.test', NULL, 'system', NULL, ?
     FROM passes WHERE id = ?`,
    [b.kit.fx.ids.id(), b.kit.clock.now(), passId],
  );

/** The env whose first link write batch runs `between` first: only the checks inside the grant can see it. */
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

describe('BO2: no holder', () => {
  it('refuses a pass with no holder email, writing nothing', async () => {
    const passId = (await b.pass()).id;
    const res = await link(passId);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('BADGE_PASS_NO_HOLDER');
    expect(await linkCount()).toBe(0);
    expect(await grantCount()).toBe(0);
  });

  it('counts a staged transfer as not claimed, in the preview and the link', async () => {
    const passId = await holderPass('holder@org.test');
    await stageTransfer(passId);
    expect(await preview(passId)).toMatchObject({ holderEmailMasked: null, holderMismatch: false });
    const res = await link(passId);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('BADGE_PASS_NO_HOLDER');
    expect(await linkCount()).toBe(0);
    expect(await grantCount()).toBe(0);
  });

  it('keeps a pass of another org or a voided one a plain not found', async () => {
    const foreign = (await b.foreignPass()).id;
    expect(await code(await link(foreign))).toBe('PASS_NOT_FOUND');
    const voided = await holderPass('holder@org.test');
    await setPass(b.kit, voided, "status = 'voided'", []);
    expect(await code(await link(voided))).toBe('PASS_NOT_FOUND');
  });

  it('refuses inside the batch when a transfer is staged after the preview', async () => {
    const passId = await holderPass('holder@org.test');
    const env = racing(async () => {
      await stageTransfer(passId);
    });
    expect(await code(await link(passId, env))).toBe('BADGE_PASS_NO_HOLDER');
    expect(await linkCount()).toBe(0);
  });
});

describe('BO2: holder mismatch', () => {
  it("refuses a pass whose holder differs from the person's other badge", async () => {
    expect((await link(await holderPass('anna@org.test'))).status).toBe(201);
    const other = await holderPass('ben@org.test');
    expect(await preview(other)).toMatchObject({ holderMismatch: true });
    const res = await link(other);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('BADGE_HOLDER_MISMATCH');
    expect(await linkCount()).toBe(1);
    expect(await grantCount()).toBe(0);
  });

  it('accepts the same holder in another case and with spaces', async () => {
    expect((await link(await holderPass('anna@org.test'))).status).toBe(201);
    const same = await holderPass(' Anna@Org.TEST ');
    expect(await preview(same)).toMatchObject({ holderMismatch: false });
    expect((await link(same)).status).toBe(201);
    expect(await linkCount()).toBe(2);
  });

  it('answers no holder before mismatch', async () => {
    expect((await link(await holderPass('anna@org.test'))).status).toBe(201);
    const bare = (await b.pass()).id;
    expect(await code(await link(bare))).toBe('BADGE_PASS_NO_HOLDER');
  });

  it("ignores an ended badge's holder", async () => {
    const first = await link(await holderPass('anna@org.test'));
    const { id } = (await first.json()) as { id: string };
    expect((await call('DELETE', `badges/${id}`)).status).toBeLessThan(300);
    expect((await link(await holderPass('ben@org.test'))).status).toBe(201);
  });

  it('refuses inside the batch when the pass holder changes after the preview', async () => {
    expect((await link(await holderPass('anna@org.test'))).status).toBe(201);
    const passId = await holderPass('anna@org.test');
    expect(await preview(passId)).toMatchObject({ holderMismatch: false });
    const env = racing(async () => {
      await startScanCredentialTransfer(b.kit, passId, {
        target: { holderEmail: 'ben@org.test', ownerUserId: null },
      });
    });
    const res = await link(passId, env);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('BADGE_HOLDER_MISMATCH');
    expect(await linkCount()).toBe(1);
    expect(await grantCount()).toBe(0);
  });
});

describe('BO2: masked preview', () => {
  const masked = async (email: string) => {
    const body = await preview(await holderPass(email));
    expect(
      StaffBadgePreviewSchema.safeParse({ passId: 'x'.repeat(8), tags: [], ...body }).success,
    ).toBe(true);
    return body.holderEmailMasked;
  };

  it('masks an ordinary address and never returns it', async () => {
    const passId = await holderPass('anna@gmail.com');
    const res = await call('GET', `badges/preview?passId=${passId}`);
    const text = await res.text();
    expect(text).toContain('a•••@g•••.com');
    expect(text).not.toContain('anna');
    expect(text).not.toContain('gmail');
  });

  it('masks a one-character local part and a multi-label domain', async () => {
    expect(await masked('a@mail.example.co.uk')).toBe('a•••@m•••.example.co.uk');
  });

  it('answers null with no holder', async () => {
    expect(await preview((await b.pass()).id)).toMatchObject({
      holderEmailMasked: null,
      holderMismatch: false,
    });
  });
});

describe('BO2: no oracle', () => {
  it('a caller without org:manage learns nothing from the holder codes', async () => {
    const reader = (await makeUser(b.kit.fx)).id;
    await grantScanMembership(b.kit.fx, b.kit.org.id, reader, ['read_only']);
    const bare = (await b.pass()).id;
    const res = await app.request(
      `${ORIGIN}/api/v1/scan-staff/${staffId}/badges?orgId=${b.kit.org.id}`,
      {
        method: 'POST',
        headers: {
          ...fake.session({ userId: reader, roles: ['user'], authTime: b.kit.clock.now() }),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ passId: bare, acceptedTags: [] }),
      },
      b.kit.env,
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await code(res)).not.toMatch(/BADGE_PASS_NO_HOLDER|BADGE_HOLDER_MISMATCH/);
    expect(await linkCount()).toBe(0);
  });
});
