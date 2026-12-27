import { env as bindings } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { fakeAuth, makeSession, makeTemplate, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { GUARDED_TABLES } from '../../platform/authority-tables.ts';
import { all, first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { watchBatch } from '../templates/testing.ts';
import { approveAppleRelease } from './apple-release-test-fixtures.ts';
import { tenantAuthorityOf } from './http.ts';
import { setupKit } from './pass-test-fixtures.ts';
import { preparePassProfilePolicies } from './profile-policies.ts';
import { sharingPolicyFixture } from './profile-policies-test-fixture.ts';
import {
  attachReviewedProfilePolicy,
  existingProfileAttachment,
} from './repo-profile-attachment.ts';
import { getPass } from './repo-read-pass.ts';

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
  if (
    !(await first(
      db,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'profile_sharing_policies'",
    ))
  )
    await migrate(registryMigration.name);
  const columns = await all<{ name: string }>(db, 'PRAGMA table_info(passes)');
  if (!columns.some((column) => column.name === 'owner_generation'))
    await db
      .prepare('ALTER TABLE passes ADD COLUMN owner_generation INTEGER NOT NULL DEFAULT 1')
      .run();
  await db.batch([
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS passes_scope_id ON passes(org_id, mode, id)'),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS profile_relationships (org_id TEXT, mode TEXT, pass_id TEXT, id TEXT, relationship_generation INTEGER, ended_at INTEGER, UNIQUE(org_id, mode, pass_id, id, relationship_generation))`,
    ),
  ]);
  if (
    !(await first(
      db,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pass_profile_policies'",
    ))
  )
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
  const policy = sharingPolicyFixture;
  await run(
    db,
    `INSERT INTO profile_sharing_policies (org_id, mode, policy_id, version, terms_json, approved_by, approved_at) VALUES (?, 'test', 'p', 1, ?, 'reviewer', ?)`,
    [kit.org.id, JSON.stringify(policy), kit.clock.now()],
  );
  kit.testRelease = await approveAppleRelease(kit, { mode: 'test' });
  let pass = await kit.pass({ mode: 'test' });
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
  const owner = await makeUser(kit.fx);
  const now = kit.clock.now();
  const invite = kit.fx.ids.id();
  await run(
    db,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at) VALUES (?, ?, ?, '["org_admin"]', ?, ?, ?, ?)`,
    [invite, kit.org.id, owner.primaryEmail, kit.fx.ids.token(), now, now + 3600_000, now],
  );
  await run(
    db,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
    [kit.fx.ids.id(), kit.org.id, owner.id, invite, now],
  );
  const fixture = await makeSession(kit.fx, { userId: owner.id });
  const session = await createSessionStore(kit.env, kit.clock).resolve(fixture.cookieValue);
  if (session?.kind !== 'session') throw new Error('Missing test session');
  const authority = await tenantAuthorityOf(
    kit.ctx,
    { ...session, mode: 'test' },
    kit.org.id,
    'passes:operate',
  );
  if (authority.kind !== 'session') throw new Error('Expected a session');
  const definitions = GUARDED_TABLES as Record<
    string,
    { org: 'org_id'; mode: 'mode'; pass: 'pass_id' }
  >;
  const oldDefinition = definitions.profile_relationships;
  definitions.profile_relationships ??= { org: 'org_id', mode: 'mode', pass: 'pass_id' };
  try {
    const policy2 = { ...policy, policyId: 'p2', familyId: 'f2', recipientId: 'r2' };
    await run(
      db,
      `INSERT INTO profile_sharing_policies (org_id, mode, policy_id, version, terms_json, approved_by, approved_at) VALUES (?, 'test', 'p2', 1, ?, ?, ?)`,
      [kit.org.id, JSON.stringify(policy2), owner.id, now],
    );
    const relationshipColumns = await all<{ name: string }>(
      db,
      'PRAGMA table_info(profile_relationships)',
    );
    if (relationshipColumns.some((column) => column.name === 'subject_id')) {
      await run(db, 'UPDATE passes SET owner_user_id = ? WHERE id = ?', [owner.id, pass.id]);
      const current = await getPass(db, pass.id, kit.org.id);
      if (!current) throw new Error('Missing owned pass');
      pass = { ...pass, ...current };
      const generation = await first<{ owner_generation: number }>(
        db,
        'SELECT owner_generation FROM passes WHERE id = ?',
        [pass.id],
      );
      if (!generation) throw new Error('Missing owner generation');
      await run(
        db,
        "INSERT INTO test_people (id, org_id, mode, user_id, opted_in_at) VALUES ('test-person', ?, 'test', ?, ?)",
        [kit.org.id, owner.id, now],
      );
      await run(
        db,
        "INSERT INTO credential_subjects (id, org_id, mode) VALUES ('subject', ?, 'test')",
        [kit.org.id],
      );
      await run(
        db,
        "INSERT INTO subject_links (id, org_id, mode, subject_id, test_person_id, started_at) VALUES ('link', ?, 'test', 'subject', 'test-person', ?)",
        [kit.org.id, now],
      );
      await run(
        db,
        "INSERT INTO profile_relationships (id, org_id, mode, pass_id, subject_id, subject_link_id, beneficiary_slot, relationship_generation, owner_generation, started_at) VALUES ('rel', ?, 'test', ?, 'subject', 'link', 'self', 1, ?, ?)",
        [kit.org.id, pass.id, generation.owner_generation, now],
      );
    } else {
      await run(
        db,
        `INSERT INTO profile_relationships (org_id, mode, pass_id, id, relationship_generation, ended_at) VALUES (?, 'test', ?, 'rel', 1, NULL)`,
        [kit.org.id, pass.id],
      );
    }
    const [pin] = await preparePassProfilePolicies(kit.ctx, kit.org.id, 'test', {
      scan: {
        profileChecks: [{ policyId: 'p2', policyVersion: 1, required: false, askAt: 'first_scan' }],
      },
    } as never);
    if (!pin) throw new Error('Missing pin');
    const currentOwner = await first<{ owner_generation: number }>(
      db,
      'SELECT owner_generation FROM passes WHERE id = ?',
      [pass.id],
    );
    if (!currentOwner) throw new Error('Missing current owner generation');
    const request = {
      check: { policyId: 'p2', policyVersion: 1, required: false, askAt: 'first_scan' as const },
      expectedPolicyEpoch: 1,
      expectedOwnerGeneration: currentOwner.owner_generation,
    };
    const attached = await attachReviewedProfilePolicy(
      kit.ctx,
      pass,
      authority,
      pin,
      'attempt',
      request,
    );
    expect(attached).toBe(pin.id);
    expect(await existingProfileAttachment(db, pass, owner.id, 'attempt', request)).toBe(pin.id);
    await expect(
      existingProfileAttachment(db, pass, owner.id, 'attempt', {
        ...request,
        check: { ...request.check, askAt: 'when_added' },
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    await expect(
      existingProfileAttachment(db, pass, owner.id, 'attempt', {
        ...request,
        expectedPolicyEpoch: 2,
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(
      await first(db, 'SELECT epoch FROM pass_profile_policy_epochs WHERE pass_id = ?', [pass.id]),
    ).toEqual({ epoch: 2 });
    expect(
      await all(db, 'SELECT state, relationship_id FROM profile_requests WHERE pass_id = ?', [
        pass.id,
      ]),
    ).toEqual([{ state: 'upcoming', relationship_id: 'rel' }]);
    const policy3 = { ...policy, policyId: 'p3', familyId: 'f3', recipientId: 'r3' };
    await run(
      db,
      `INSERT INTO profile_sharing_policies (org_id, mode, policy_id, version, terms_json, approved_by, approved_at) VALUES (?, 'test', 'p3', 1, ?, ?, ?)`,
      [kit.org.id, JSON.stringify(policy3), owner.id, now],
    );
    const [pin3] = await preparePassProfilePolicies(kit.ctx, kit.org.id, 'test', {
      scan: {
        profileChecks: [{ policyId: 'p3', policyVersion: 1, required: false, askAt: 'when_added' }],
      },
    } as never);
    if (!pin3) throw new Error('Missing race pin');
    const race = watchBatch(kit.env, 'INSERT INTO pass_profile_policies', () =>
      run(db, 'UPDATE pass_profile_policy_epochs SET epoch = epoch + 1 WHERE pass_id = ?', [
        pass.id,
      ]),
    );
    await expect(
      attachReviewedProfilePolicy({ ...kit.ctx, env: race.env }, pass, authority, pin3, 'race', {
        check: { policyId: 'p3', policyVersion: 1, required: false, askAt: 'when_added' },
        expectedPolicyEpoch: 2,
        expectedOwnerGeneration: currentOwner.owner_generation,
      }),
    ).rejects.toMatchObject({ code: 'PASS_CONFLICT' });
    expect(race.fired()).toBe(1);
    expect(
      await first(
        db,
        "SELECT count(*) AS n FROM pass_profile_policies WHERE policy_id = 'p3' AND pass_id = ?",
        [pass.id],
      ),
    ).toEqual({ n: 0 });
    const policy4 = { ...policy, policyId: 'p4', familyId: 'f4', recipientId: 'r4' };
    await run(
      db,
      `INSERT INTO profile_sharing_policies (org_id, mode, policy_id, version, terms_json, approved_by, approved_at) VALUES (?, 'test', 'p4', 1, ?, ?, ?)`,
      [kit.org.id, JSON.stringify(policy4), owner.id, now],
    );
    const fake = fakeAuth('https://wallet.test');
    const app = createApp({
      stores: { ...fake.stores, sessions: createSessionStore(kit.env, kit.clock) },
      clock: kit.clock,
    });
    const stateResponse = await app.request(
      `https://wallet.test/api/v1/passes/${pass.id}/profile-policies`,
      { headers: { ...fixture.headers, 'x-passbook-mode': 'test' } },
      kit.env,
    );
    expect(stateResponse.status).toBe(200);
    expect(await stateResponse.json()).toMatchObject({
      expectedPolicyEpoch: 3,
      expectedOwnerGeneration: currentOwner.owner_generation,
      policies: expect.arrayContaining([
        expect.objectContaining({ policyId: 'p' }),
        expect.objectContaining({ policyId: 'p2' }),
      ]),
    });
    const post = (body: object) =>
      app.request(
        `https://wallet.test/api/v1/passes/${pass.id}/profile-policies`,
        {
          method: 'POST',
          headers: {
            ...fixture.headers,
            'x-passbook-mode': 'test',
            'content-type': 'application/json',
            'idempotency-key': 'api-attempt',
          },
          body: JSON.stringify(body),
        },
        kit.env,
      );
    const body = {
      check: { policyId: 'p4', policyVersion: 1, required: false, askAt: 'when_added' },
      expectedPolicyEpoch: 3,
      expectedOwnerGeneration: currentOwner.owner_generation,
    };
    const firstResponse = await post(body);
    expect(firstResponse.status).toBe(201);
    const firstBody = await firstResponse.json();
    const replay = await post(body);
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual(firstBody);
    expect((await post({ ...body, check: { ...body.check, askAt: 'first_scan' } })).status).toBe(
      409,
    );
  } finally {
    if (oldDefinition) definitions.profile_relationships = oldDefinition;
    else delete definitions.profile_relationships;
  }
  await run(
    db,
    'UPDATE profile_sharing_policies SET retired_at = ? WHERE org_id = ? AND policy_id = ?',
    [kit.clock.now(), kit.org.id, 'p'],
  );
  await expect(kit.pass({ mode: 'test' })).rejects.toMatchObject({
    code: 'TEMPLATE_RELEASE_CONFLICT',
  });
});
