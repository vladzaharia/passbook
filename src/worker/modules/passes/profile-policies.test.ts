import { env as bindings } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { makeTemplate } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { approveAppleRelease } from './apple-release-test-fixtures.ts';
import { setupKit } from './pass-test-fixtures.ts';

const PASS_POLICY_MIGRATION = '0615_pass_profile_policies.sql';

it('pins every approved policy during issuance and refuses after retirement', async () => {
  const db = bindings.DB;
  const migrate = async (name: string) => {
    const migration = bindings.TEST_MIGRATIONS.find((m) => m.name === name);
    if (!migration) throw new Error(`Missing ${name}`);
    await db.batch(migration.queries.map((sql) => db.prepare(sql)));
  };
  const registryMigration = bindings.TEST_MIGRATIONS.find((m) =>
    m.name.endsWith('_profile_sharing_policies.sql'),
  );
  if (!registryMigration) throw new Error('Missing profile policy registry migration');
  await migrate(registryMigration.name);
  await db.batch([
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS passes_scope_id ON passes(org_id, mode, id)'),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS profile_relationships (org_id TEXT, mode TEXT, pass_id TEXT, id TEXT, relationship_generation INTEGER, UNIQUE(org_id, mode, pass_id, id, relationship_generation))`,
    ),
  ]);
  await migrate(PASS_POLICY_MIGRATION);
  const check = { policyId: 'p', policyVersion: 1, required: false, askAt: 'when_added' as const };
  const kit = await setupKit({
    approvedReleases: false,
    template: (id) => {
      const template = makeTemplate({ id });
      template.resolved.manifest.scan = {
        actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
        profileChecks: [check],
      };
      return template;
    },
  });
  const policy = {
    policyId: 'p',
    version: 1,
    familyId: 'f',
    recipientId: 'r',
    audienceId: 'staff',
    audience: 'Staff',
    recipient: 'Arc',
    action: 'check_in',
    beneficiary: 'pass_beneficiary',
    assurance: 'self',
    use: 'once',
    channel: 'staff_view',
    durationSeconds: 3600,
    history: 'none',
    retention: 'Until visit',
    updates: 'reauthorize',
    alternative: 'Staff review',
    allowedAskAt: ['when_added', 'first_scan'],
    allowedRequired: [false, true],
    purpose: 'day_pass_eligibility',
    outputs: ['full_name'],
  };
  await run(
    db,
    `INSERT INTO profile_sharing_policies (org_id, mode, policy_id, version, terms_json, approved_by, approved_at) VALUES (?, 'test', 'p', 1, ?, 'reviewer', ?)`,
    [kit.org.id, JSON.stringify(policy), kit.clock.now()],
  );
  kit.testRelease = await approveAppleRelease(kit, { mode: 'test' });
  const pass = await kit.pass({ mode: 'test' });
  const pins = await all<{
    policy_id: string;
    required: number;
    ask_at: string;
    terms_json: string;
  }>(
    db,
    'SELECT policy_id, required, ask_at, terms_json FROM pass_profile_policies WHERE pass_id = ?',
    [pass.id],
  );
  expect(pins).toHaveLength(1);
  expect(pins[0]).toMatchObject({
    policy_id: 'p',
    required: 0,
    ask_at: 'when_added',
    terms_json: JSON.stringify(policy),
  });
  await run(
    db,
    'UPDATE profile_sharing_policies SET retired_at = ? WHERE org_id = ? AND policy_id = ?',
    [kit.clock.now(), kit.org.id, 'p'],
  );
  await expect(kit.pass({ mode: 'test' })).rejects.toMatchObject({
    code: 'TEMPLATE_RELEASE_CONFLICT',
  });
});
