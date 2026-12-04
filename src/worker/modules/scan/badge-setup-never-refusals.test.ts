import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { type NeverKit, neverKit } from './badge-setup-never-test-fixtures.ts';
import { startScanCredentialTransfer } from './test-kit.ts';

let k: NeverKit;
beforeEach(async () => {
  k = await neverKit();
});

const TABLES = [
  'scan_staff_badges',
  'authority_grants',
  'audit_log',
  'outbox',
  'idempotent_requests',
] as const;

/** Everything a refused link must leave as it was. */
async function snapshot() {
  const rows = await Promise.all(TABLES.map((t) => k.b.countOf(t)));
  return { rows, mail: k.mail.length, marks: await k.b.marks(k.staffId) };
}

const refused = async (passId: string, env?: AppEnv) => {
  const res = await k.app.request(
    `https://wallet.test/api/v1/scan-staff/${k.staffId}/badges?orgId=${k.b.kit.org.id}`,
    {
      method: 'POST',
      headers: {
        ...k.fake.session({ userId: k.adminId, roles: ['user'], authTime: k.now() }),
        'content-type': 'application/json',
        'idempotency-key': 'never-refused',
      },
      body: JSON.stringify({ passId, acceptedTags: [] }),
    },
    env ?? k.b.kit.env,
  );
  return { status: res.status, text: await res.text() };
};

/** The env whose first link write batch runs `between` first: only checks inside the grant see it. */
function racing(between: () => Promise<void>): AppEnv {
  const real = k.b.kit.env.DB;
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
  return { ...k.b.kit.env, DB };
}

describe('BO4 a refused link writes nothing and shows no code', () => {
  it('refuses a pass with no holder', async () => {
    const passId = (await k.b.pass()).id;
    const before = await snapshot();
    const out = await refused(passId);
    expect(out.status).toBe(409);
    expect(out.text).toContain('BADGE_PASS_NO_HOLDER');
    expect(out.text).not.toMatch(/setupCode/);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a pass with a pending transfer, and does not name the staged holder', async () => {
    const passId = (await k.b.pass({ holderEmail: 'holder@org.test' })).id;
    await run(
      k.b.db,
      `INSERT INTO pass_credential_transfers
        (id, pass_id, org_id, mode, state, source_generation, source_version, source_revision, source_row_version,
         source_lifecycle_generation, source_link_generation, target_holder_email, target_owner_user_id,
         requested_by_type, requested_by_id, requested_at)
       SELECT ?, id, org_id, mode, 'pending', credential_generation, version, revision, row_version,
         lifecycle_generation, link_generation + 1, 'staged@org.test', NULL, 'system', NULL, ?
       FROM passes WHERE id = ?`,
      [k.b.kit.fx.ids.id(), k.now(), passId],
    );
    const before = await snapshot();
    const out = await refused(passId);
    expect(out.status).toBe(409);
    expect(out.text).toContain('BADGE_PASS_NO_HOLDER');
    expect(out.text).not.toContain('staged@org.test');
    expect(out.text).not.toContain('holder@org.test');
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a mismatched holder, and shows neither address', async () => {
    await k.link({}, 'anna@org.test');
    const other = (await k.b.pass({ holderEmail: 'ben@org.test' })).id;
    const before = await snapshot();
    const out = await refused(other);
    expect(out.status).toBe(409);
    expect(out.text).toContain('BADGE_HOLDER_MISMATCH');
    expect(out.text).not.toContain('anna@org.test');
    expect(out.text).not.toContain('ben@org.test');
    expect(out.text).not.toMatch(/setupCode/);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses inside the batch when the holder changed between preview and link', async () => {
    await k.link({}, 'anna@org.test');
    const passId = (await k.b.pass({ holderEmail: 'anna@org.test' })).id;
    const preview = await k.call('GET', `badges/preview?passId=${passId}`);
    expect(await preview.text()).toContain('"holderMismatch":false');
    const before = await snapshot();
    const env = racing(async () => {
      await startScanCredentialTransfer(k.b.kit, passId, {
        target: { holderEmail: 'ben@org.test', ownerUserId: null },
      });
    });
    const out = await refused(passId, env);
    expect(out.status).toBe(409);
    expect(out.text).toContain('BADGE_HOLDER_MISMATCH');
    expect(out.text).not.toMatch(/setupCode/);
    const after = await snapshot();
    // The staged transfer itself writes its own rows; the link wrote none.
    expect(after.rows[0]).toBe(before.rows[0]);
    expect(after.rows[1]).toBe(before.rows[1]);
    expect(after.marks).toEqual(before.marks);
  });

  it('leaves a refused link with no stored code anywhere', async () => {
    const passId = (await k.b.pass()).id;
    await refused(passId);
    expect(
      await k.b.countOf('scan_staff_badges', 'staff_id = ? AND setup_code_hash IS NOT NULL', [
        k.staffId,
      ]),
    ).toBe(0);
  });
});
