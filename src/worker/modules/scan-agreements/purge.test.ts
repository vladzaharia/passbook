import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { runOrgPurge } from '../../workflows/org-purge.ts';
import { fakeStep, populateOrg } from '../org-lifecycle/lifecycle-test-fixtures.ts';
import { closeOrg } from '../org-lifecycle/service.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';

const DAY = 86_400_000;
let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const TABLES = ['scan_agreement_acceptances', 'scan_agreement_versions', 'scan_agreements'];
const count = async (table: string, orgId: string) =>
  (
    await first<{ n: number }>(
      rk.kit.env.DB,
      `SELECT count(*) AS n FROM ${table} WHERE org_id = ?`,
      [orgId],
    )
  )?.n;

async function seed(orgId: string, passId: string) {
  const { env, fx } = rk.kit;
  const [agreement, version] = [fx.ids.id(), fx.ids.id()];
  await run(
    env.DB,
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', 1, 1)",
    [agreement, orgId],
  );
  await run(
    env.DB,
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'T', 'b', 1, 1)",
    [version, agreement, orgId],
  );
  await run(
    env.DB,
    "INSERT INTO scan_agreement_acceptances (id, org_id, mode, pass_id, version_id, accepted_at, signer_role, typed_name) VALUES (?, ?, 'live', ?, ?, 1, 'self', 'Ada')",
    [fx.ids.id(), orgId, passId, version],
  );
}

describe('agreements: org purge', () => {
  it('removes all three tables for the closed org and keeps another org', async () => {
    const { kit } = rk;
    const a = await populateOrg(rk, 'agr-a');
    const b = await populateOrg(rk, 'agr-b');
    for (const o of [a, b]) await seed(o.orgId, o.passes[0] as string);
    for (const t of TABLES) expect(await count(t, a.orgId)).toBe(1);
    await closeOrg(kit.ctx, { type: 'system', id: null }, a.orgId, {
      kind: 'platform',
      ...(await rk.platform()),
    });
    kit.clock.advance(31 * DAY);
    const result = await runOrgPurge(
      kit.env,
      { orgId: a.orgId },
      fakeStep(undefined, kit.clock),
      undefined,
      kit.clock,
      2,
    );
    expect(result.state).toBe('purged');
    for (const t of TABLES) {
      expect(await count(t, a.orgId)).toBe(0);
      expect(await count(t, b.orgId)).toBe(1);
    }
  });
});
