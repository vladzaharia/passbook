import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { IdpStatusSchema } from '../../../shared/contracts/idp-status.ts';
import { OperationSchema } from '../../../shared/contracts/operations.ts';
import { all, run } from '../../platform/db.ts';
import { f } from './ops-test-fixtures.ts';
import {
  admin,
  installSetupRig,
  opOf,
  read,
  rig,
  runNext,
  SETUP,
  start,
} from './setup-test-fixtures.ts';

installSetupRig();

const settingsKey = async () => {
  const key = await makeApiKey(f(), {
    orgId: null,
    kind: 'platform',
    scopes: ['platform:settings'],
    expiresAt: rig.h.clock.now() + 30 * 86_400_000,
    ipAllow: ['198.51.100.0/24'],
  });
  return { ...key.headers, 'cf-connecting-ip': '198.51.100.7' };
};

const fresh = () =>
  Object.assign(rig.idp.setup.signup, {
    allowUserSignups: 'disabled',
    emailVerification: 'disabled',
  });

describe('a Platform key and the sign-up policy', () => {
  it('is refused for a live run of every item, of signup_settings, and with any acceptUnverified', async () => {
    const headers = await settingsKey();
    for (const body of [
      { dryRun: false },
      { dryRun: false, items: ['signup_settings'] },
      { dryRun: false, items: ['groups', 'signup_settings'] },
      { dryRun: false, items: [] },
      { dryRun: false, items: ['groups'], acceptUnverified: 0 },
      { dryRun: false, acceptUnverified: 3 },
      { dryRun: 'false' },
    ])
      await expectProblem(await start(SETUP, 'POST', headers, body), 403, 'PERSON_REQUIRED');
    expect(rig.queue.jobs).toEqual([]);
    expect(rig.idp.writes).toBe(0);
  });

  it('may still preview, with or without a body, and run other items live', async () => {
    const headers = await settingsKey();
    for (const body of [undefined, {}, { dryRun: true }, { dryRun: true, acceptUnverified: 2 }]) {
      expect((await start(SETUP, 'POST', headers, body)).status).toBe(202);
      await run(rig.h.env.DB, 'DELETE FROM operations');
    }
    fresh();
    const live = await start(SETUP, 'POST', headers, { dryRun: false, items: ['groups'] });
    expect(live.status).toBe(202);
    expect(rig.idp.setup.signup.emailVerification).toBe('disabled');
  });

  it('a key-started run never writes the policy, whatever the target says', async () => {
    fresh();
    const a = await admin();
    const op = await opOf(await start(SETUP, 'POST', a.headers, { dryRun: false }));
    await run(rig.h.env.DB, "UPDATE operations SET actor_type = 'api_key' WHERE id = ?", [op.id]);
    await runNext(op);
    expect(rig.idp.setup.signup.emailVerification).toBe('disabled');
    expect(
      await all(rig.h.env.DB, "SELECT 1 FROM audit_log WHERE action = 'idp.setup.signup_settings'"),
    ).toEqual([]);
  });

  it('a platform admin session still runs everything', async () => {
    fresh();
    const a = await admin();
    expect((await start(SETUP, 'POST', a.headers, { dryRun: false })).status).toBe(202);
  });
});

describe('a binding older than this Worker', () => {
  const oldShape = () => {
    const real = rig.idp.health.bind(rig.idp);
    rig.idp.health = async () => {
      const { setupBlock: _b, signup: _s, client: _c, ...old } = await real();
      return old as Awaited<ReturnType<typeof real>>;
    };
  };

  it('answers status with binding_outdated instead of a 500', async () => {
    oldShape();
    const a = await admin();
    const res = await rig.h.call('/api/v1/platform/idp', { headers: a.headers });
    expect(res.status).toBe(200);
    const status = IdpStatusSchema.parse(await res.json());
    expect(status).toMatchObject({ connected: true, signup: null, client: null });
    expect(status.setupBlock).toEqual(['binding_outdated']);
    expect(status.issues).toContainEqual({
      code: 'binding_outdated',
      role: null,
      severity: 'blocks_setup',
      fix: 'deploy',
    });
  });

  it('reads Set up as blocked, and a live start fails closed', async () => {
    oldShape();
    const a = await admin();
    const res = await rig.h.call(SETUP, { headers: a.headers });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({
          key: 'polaris_settings',
          status: 'blocked',
          reason: 'binding_outdated',
        }),
      ]),
    });
    const op = await opOf(await start(SETUP, 'POST', a.headers, { dryRun: false }));
    await runNext(op);
    const done = await read(op.id, a.headers);
    expect(done.status).toBe('failed');
    expect(rig.idp.writes).toBe(0);
  });
});

describe('a live preflight', () => {
  it('reads fresh health even when cached health says the policy is at target', async () => {
    fresh();
    rig.idp.setup.signup.unverified = 5;
    const real = rig.idp.health.bind(rig.idp);
    rig.idp.health = async () => ({
      ...(await real()),
      signup: {
        allowUserSignups: 'withToken',
        emailVerification: 'required',
        requireUserEmail: true,
        emailsVerified: false,
        defaultGroups: 0,
        mail: true,
      },
    });
    const a = await admin();
    const res = await start(SETUP, 'POST', a.headers, { dryRun: false });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'IDP_SETUP_UNVERIFIED', used: 5 });
  });
});

describe('a retry after the write but before the audit row', () => {
  it('writes the missing audit row once, not twice', async () => {
    fresh();
    const a = await admin();
    const db = rig.h.env.DB;
    await run(
      db,
      `CREATE TRIGGER no_signup_audit BEFORE INSERT ON audit_log
       WHEN NEW.action = 'idp.setup.signup_settings'
       BEGIN SELECT RAISE(ABORT, 'audit down'); END`,
    );
    const op = await opOf(await start(SETUP, 'POST', a.headers, { dryRun: false }));
    await runNext(op);
    await run(db, 'DROP TRIGGER no_signup_audit');
    expect(rig.idp.setup.signup.emailVerification).toBe('required');
    const failed = await read(op.id, a.headers);
    expect(failed.status).toBe('failed');
    const retry = await start(`/api/v1/operations/${op.id}/retry`, 'POST', a.headers);
    expect(retry.status).toBe(200);
    await runNext(OperationSchema.parse(await retry.json()));
    const rows = await all<{ detail: string }>(
      db,
      "SELECT detail FROM audit_log WHERE action = 'idp.setup.signup_settings'",
    );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toMatchObject({
      result: 'changed',
      operationId: op.id,
    });
  });
});
