import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeSession } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { KEY_SCOPES } from '../developer/key-scopes.ts';
import { workbenchKit } from './workbench-test-fixtures.ts';

let t: Awaited<ReturnType<typeof workbenchKit>>;
beforeAll(async () => {
  t = await workbenchKit();
});
afterAll(() => vi.unstubAllGlobals());

const NAME = '0347_sandbox_key_scopes.sql';
const backfill = () =>
  (
    t.kit.env as unknown as { TEST_MIGRATIONS: { name: string; queries: string[] }[] }
  ).TEST_MIGRATIONS.find((m) => m.name === NAME)?.queries ?? [];
const apply = async () => {
  for (const q of backfill()) await run(t.kit.env.DB, q);
};
/** A key as an older release made it (the identity trigger forbids a scopes change). */
const holding = async (id: string, without: string[]) => {
  await run(t.kit.env.DB, 'DROP TRIGGER IF EXISTS api_keys_identity_immutable');
  await run(t.kit.env.DB, 'UPDATE api_keys SET scopes = ? WHERE id = ?', [
    JSON.stringify(KEY_SCOPES.filter((s) => !without.includes(s))),
    id,
  ]);
};
const revokedOf = async (id: string) =>
  (
    await all<{ r: number | null }>(
      t.kit.env.DB,
      'SELECT revoked_at AS r FROM api_keys WHERE id = ?',
      [id],
    )
  )[0]?.r;
const auditOf = async (id: string) =>
  (
    await all<{ n: number }>(
      t.kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ? AND action = 'api_key.revoke' AND actor_type = 'system'",
      [id],
    )
  )[0]?.n;

describe('0347 revokes only keys a Workbench token cannot be made from', () => {
  it('a key from before 11-26 goes, one from 11-26 to 11-30 and a current one stay; one audit row each, once', async () => {
    const old = await t.developer();
    const mid = await t.developer();
    const now = await t.developer();
    await holding(old.key.id, [
      'logs:read',
      'members:read',
      'nfc:read',
      'nfc:write',
      'billing:read',
    ]);
    await holding(mid.key.id, ['billing:read', 'audit:read']);
    await apply();
    expect(await revokedOf(old.key.id)).toBe(1796000000000);
    expect(await revokedOf(mid.key.id)).toBeNull();
    expect(await revokedOf(now.key.id)).toBeNull();
    expect(await auditOf(old.key.id)).toBe(1);
    expect(await auditOf(mid.key.id)).toBe(0);
    expect(await auditOf(now.key.id)).toBe(0);
    await apply();
    expect(await auditOf(old.key.id)).toBe(1);
    await t.wbMint(mid.browser, mid.made.orgId);
    await expectProblem(
      await t.call('POST', '/workbench/token', old.browser, { orgId: old.made.orgId }),
      409,
      'SANDBOX_KEY_MISSING',
    );
  });

  it('a Live key, a key another person made and a key in a regular org are kept', async () => {
    const live = await t.developer();
    const other = await t.developer();
    const regular = await t.member();
    const drift = ['logs:read', 'members:read', 'nfc:read', 'nfc:write'];
    await holding(live.key.id, drift);
    await run(t.kit.env.DB, "UPDATE api_keys SET mode = 'live' WHERE id = ?", [live.key.id]);
    await holding(other.key.id, drift);
    await run(t.kit.env.DB, 'UPDATE api_keys SET created_by = ? WHERE id = ?', [
      regular.user.id,
      other.key.id,
    ]);
    const inRegular = t.kit.f.ids.id();
    // A copy of the made key, in the regular org, made by its member.
    const [row] = await all<Record<string, unknown>>(
      t.kit.env.DB,
      'SELECT * FROM api_keys WHERE id = ?',
      [other.key.id],
    );
    const copy: Record<string, unknown> = {
      ...row,
      id: inRegular,
      org_id: regular.orgId,
      prefix: 'pbp_test_zz',
      key_hash: t.kit.f.ids.token(),
      created_by: regular.user.id,
      membership_id: regular.membershipId,
      mode: 'test',
    };
    const cols = Object.keys(copy);
    await run(
      t.kit.env.DB,
      `INSERT INTO api_keys (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map((c) => copy[c] as string | number | null),
    );
    await apply();
    expect(await revokedOf(live.key.id)).toBeNull();
    expect(await revokedOf(other.key.id)).toBeNull();
    expect(await revokedOf(inRegular)).not.toBe(1796000000000);
  });

  it('a real reset, then a mint: 409 and no key made', async () => {
    const d = await t.developer();
    const pending: Promise<unknown>[] = [];
    const ectx = {
      waitUntil: (p: Promise<unknown>) => void pending.push(p),
      passThroughOnException() {},
    } as unknown as ExecutionContext;
    const s = await makeSession(t.kit.f, { userId: d.user.id, roles: ['user', 'developer'] });
    const res = await t.app.request(
      'https://wallet.test/api/v1/developer/sandbox/reset',
      {
        method: 'POST',
        headers: { ...s.headers, ...d.browser, 'content-type': 'application/json' },
        body: JSON.stringify({ turnstileToken: 'ok' }),
      },
      t.kit.env,
      ectx,
    );
    expect(res.status, await res.clone().text()).toBe(202);
    await Promise.all(pending.splice(0));
    const count = async () =>
      (
        await all<{ n: number }>(
          t.kit.env.DB,
          'SELECT COUNT(*) AS n FROM api_keys WHERE org_id = ?',
          [d.made.orgId],
        )
      )[0]?.n;
    const before = await count();
    await expectProblem(
      await t.call('POST', '/workbench/token', d.browser, { orgId: d.made.orgId }),
      409,
      'SANDBOX_KEY_MISSING',
    );
    expect(await count()).toBe(before);
  });
});
