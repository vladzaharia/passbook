import { env as bindings } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import {
  fakeAuth,
  fixtures,
  makeEnv,
  makeOrg,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';

const PROFILE_POLICY_MIGRATION = '0609_profile_sharing_policies.sql';
const ORIGIN = 'https://wallet.test';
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

it('authorizes only a Test reviewer in the same organization and preserves version terms', async () => {
  const clock = new ManualClock();
  const env = await makeEnv();
  const migration = bindings.TEST_MIGRATIONS.find((item) => item.name === PROFILE_POLICY_MIGRATION);
  if (!migration) throw new Error('Missing profile sharing migration');
  const existing = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'profile_sharing_policies'",
  ).first();
  if (!existing) await env.DB.batch(migration.queries.map((sql) => env.DB.prepare(sql)));
  const f = fixtures(env, clock);
  const org = await makeOrg(f);
  const other = await makeOrg(f);
  const person = await makeUser(f);
  const now = clock.now();
  const invite = f.ids.id();
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at) VALUES (?, ?, ?, '["org_admin"]', ?, ?, ?, ?)`,
    [invite, org.id, person.primaryEmail, f.ids.token(), now, now + 3600_000, now],
  );
  await run(
    env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
    [f.ids.id(), org.id, person.id, invite, now],
  );
  const viewer = await makeUser(f);
  const viewerInvite = f.ids.id();
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at) VALUES (?, ?, ?, '["read_only"]', ?, ?, ?, ?)`,
    [viewerInvite, org.id, viewer.primaryEmail, f.ids.token(), now, now + 3600_000, now],
  );
  await run(
    env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, '["read_only"]', ?)`,
    [f.ids.id(), org.id, viewer.id, viewerInvite, now],
  );
  const viewerSession = await makeSession(f, { userId: viewer.id });
  const session = await makeSession(f, { userId: person.id });
  const fake = fakeAuth(ORIGIN);
  const app = createApp({
    stores: { ...fake.stores, sessions: createSessionStore(env, clock) },
    clock,
  });
  const call = (orgId: string, mode: string, body: unknown = policy, headers = session.headers) =>
    app.request(
      `${ORIGIN}/api/v1/templates/profile-policies?orgId=${orgId}`,
      {
        method: 'POST',
        headers: { ...headers, 'x-passbook-mode': mode, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      env,
    );
  expect((await call(org.id, 'test', policy, viewerSession.headers)).status).toBe(403);
  expect((await call(org.id, 'live')).status).toBe(403);
  expect((await call(other.id, 'test')).status).toBe(403);
  expect((await call(org.id, 'test', { ...policy, purpose: 'unknown' })).status).toBe(422);
  expect(
    (
      await call(org.id, 'test', {
        ...policy,
        purpose: 'visit_receipt',
        outputs: ['email'],
        channel: 'email_delivery',
        allowedRequired: [true],
      })
    ).status,
  ).toBe(422);
  expect((await call(org.id, 'test')).status).toBe(201);
  expect((await call(org.id, 'test', { ...policy, recipient: 'Other' })).status).toBe(409);
  expect((await call(org.id, 'test', { ...policy, version: 3 })).status).toBe(409);
  expect((await call(org.id, 'test', { ...policy, policyId: 'new', familyId: 'new' })).status).toBe(
    409,
  );
  expect((await call(org.id, 'test', { ...policy, version: 2, recipientId: 'other' })).status).toBe(
    409,
  );
  expect((await call(org.id, 'test', { ...policy, version: 2 })).status).toBe(201);
  const read = (cursor = '') =>
    app.request(
      `${ORIGIN}/api/v1/templates/profile-policies?orgId=${org.id}&limit=1&cursor=${encodeURIComponent(cursor)}`,
      { headers: { ...session.headers, 'x-passbook-mode': 'test' } },
      env,
    );
  expect(await (await read()).json()).toMatchObject({ items: [{ version: 1 }], nextCursor: '1:p' });
  expect(await (await read('1:p')).json()).toMatchObject({
    items: [{ version: 2 }],
    nextCursor: null,
  });
  expect((await read('malformed')).status).toBe(422);
  const audit = await first<{ n: number }>(
    env.DB,
    "SELECT count(*) AS n FROM audit_log WHERE action = 'template.profile_policy_approve' AND org_id = ?",
    [org.id],
  );
  expect(audit?.n).toBe(2);
});
