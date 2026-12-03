import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { SetupStatusSchema } from '../../../shared/contracts/idp-setup.ts';
import { IdpStatusSchema } from '../../../shared/contracts/idp-status.ts';
import { all } from '../../platform/db.ts';
import { f } from './ops-test-fixtures.ts';
import {
  admin,
  idsOf,
  installSetupRig,
  opOf,
  read,
  rig,
  runNext,
  SETUP,
  setupOnce,
  start,
} from './setup-test-fixtures.ts';

installSetupRig();

const item = async (headers: Record<string, string>, key: string) =>
  SetupStatusSchema.parse(await (await rig.h.call(SETUP, { headers })).json()).items.find(
    (i) => i.key === key,
  );

const fresh = () => {
  Object.assign(rig.idp.setup.signup, {
    allowUserSignups: 'disabled',
    emailVerification: 'disabled',
  });
};

describe('the polaris_settings item', () => {
  it('blocks only on what the binding lists in setupBlock', async () => {
    const a = await admin();
    const real = rig.idp.health.bind(rig.idp);
    rig.idp.health = async () => ({
      ...(await real()),
      unsafe: ['role_unplaced:console'],
      warnings: ['x'],
    });
    expect((await item(a.headers, 'polaris_settings'))?.status).toBe('done');
    rig.idp.health = async () => ({
      ...(await real()),
      setupBlock: ['env_layout', 'group_protected'],
    });
    expect(await item(a.headers, 'polaris_settings')).toMatchObject({
      status: 'blocked',
      reason: 'env_layout',
      counts: { reasons: 2 },
    });
  });
});

describe('the signup_settings item', () => {
  it('is done at the target, and needed with from and to rows when it is not', async () => {
    const a = await admin();
    expect((await item(a.headers, 'signup_settings'))?.status).toBe('done');
    fresh();
    expect(await item(a.headers, 'signup_settings')).toMatchObject({
      status: 'needed',
      rows: [
        { key: 'allowUserSignups', from: 'disabled', to: 'withToken' },
        { key: 'emailVerification', from: 'disabled', to: 'required' },
      ],
    });
  });

  it('is blocked for the owner when mail or the email policy is not ready', async () => {
    const a = await admin();
    fresh();
    rig.idp.setup.signup.mail = false;
    expect(await item(a.headers, 'signup_settings')).toMatchObject({
      status: 'blocked',
      reason: 'signup_needs_mail',
      owner: true,
    });
    rig.idp.setup.signup.mail = true;
    rig.idp.setup.signup.emailsVerified = true;
    expect(await item(a.headers, 'signup_settings')).toMatchObject({
      status: 'blocked',
      reason: 'signup_needs_email_policy',
    });
  });
});

describe('setting the sign-up policy', () => {
  it('a dry run counts the accounts it would lock out and writes nothing', async () => {
    fresh();
    rig.idp.setup.signup.unverified = 3;
    const { done } = await setupOnce({});
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    expect(idsOf(done)).toMatchObject({ signup_settings: 'would', unverifiedUsers: '3' });
    expect(rig.idp.writes).toBe(0);
    expect(rig.idp.setup.signup.emailVerification).toBe('disabled');
  });

  it('a live run sets both keys and audits the two enums, never another value', async () => {
    fresh();
    const { done } = await setupOnce({ dryRun: false });
    expect(done.status, JSON.stringify(done.error)).toBe('waiting');
    expect(rig.idp.setup.signup).toMatchObject({
      allowUserSignups: 'withToken',
      emailVerification: 'required',
    });
    const rows = await all<{ detail: string }>(
      rig.h.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'idp.setup.signup_settings'",
    );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toMatchObject({
      item: 'signup_settings',
      result: 'changed',
      from: { allowUserSignups: 'disabled', emailVerification: 'disabled' },
      to: { allowUserSignups: 'withToken', emailVerification: 'required' },
    });
    expect(Object.keys(JSON.parse(rows[0]?.detail ?? '{}')).sort()).toEqual([
      'from',
      'item',
      'operationId',
      'result',
      'to',
    ]);
  });

  it('refuses a lockout without the count: 409 IDP_SETUP_UNVERIFIED carrying it, and writes nothing', async () => {
    fresh();
    rig.idp.setup.signup.unverified = 4;
    const a = await admin();
    const res = await start(SETUP, 'POST', a.headers, { dryRun: false });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'IDP_SETUP_UNVERIFIED', used: 4 });
    expect(rig.idp.writes).toBe(0);
    expect(rig.queue.jobs).toEqual([]);
  });

  it('refuses a count lower than the accounts there are now, and says how many', async () => {
    fresh();
    rig.idp.setup.signup.unverified = 4;
    const a = await admin();
    const res = await start(SETUP, 'POST', a.headers, { dryRun: false, acceptUnverified: 2 });
    expect(await res.json()).toMatchObject({ code: 'IDP_SETUP_UNVERIFIED', used: 4 });
    expect(rig.idp.writes).toBe(0);
  });

  it('runs once the caller sends the count it saw, and carries it in the run', async () => {
    fresh();
    rig.idp.setup.signup.unverified = 4;
    const a = await admin();
    const op = await opOf(
      await start(SETUP, 'POST', a.headers, { dryRun: false, acceptUnverified: 4 }),
    );
    expect(op.target?.id).toBe('live::a4');
    await runNext(op);
    expect((await read(op.id, a.headers)).error).toBeNull();
    expect(rig.idp.setup.signup.emailVerification).toBe('required');
  });

  it('stops the run, writing nothing, when more accounts appeared after the count was sent', async () => {
    fresh();
    rig.idp.setup.signup.unverified = 4;
    const a = await admin();
    const op = await opOf(
      await start(SETUP, 'POST', a.headers, { dryRun: false, acceptUnverified: 4 }),
    );
    rig.idp.setup.signup.unverified = 5;
    await runNext(op);
    expect((await read(op.id, a.headers)).error).toMatchObject({
      code: 'IDP_SETUP_UNVERIFIED',
      step: 'signup_settings',
    });
    expect(rig.idp.setup.signup.emailVerification).toBe('disabled');
  });

  it('skips the step when the owner must act first, and goes on', async () => {
    fresh();
    rig.idp.setup.signup.mail = false;
    const { done } = await setupOnce({ dryRun: false });
    expect(done.error).toBeNull();
    expect(done.steps.find((x) => x.key === 'signup_settings')?.state).toBe('skipped');
    expect(rig.idp.setup.signup.emailVerification).toBe('disabled');
    expect(rig.idp.setup.client.restricted).toBe(true);
  });

  it('a preview names the step the owner must do', async () => {
    fresh();
    rig.idp.setup.signup.mail = false;
    const { done } = await setupOnce({});
    expect(idsOf(done).signup_settings).toBe('owner');
  });

  it('is blocked for the owner while new sign-ups would join default groups', async () => {
    const a = await admin();
    fresh();
    const real = rig.idp.health.bind(rig.idp);
    rig.idp.health = async () => {
      const h = await real();
      return { ...h, signup: h.signup && { ...h.signup, defaultGroups: 2 } };
    };
    expect(await item(a.headers, 'signup_settings')).toMatchObject({
      status: 'blocked',
      reason: 'signup_default_groups',
      owner: true,
    });
  });

  it('maps a binding refusal of the layout to a stable code', async () => {
    fresh();
    rig.idp.setup.signup.refuse = 'config_layout';
    const { done } = await setupOnce({ dryRun: false });
    expect(done.error).toMatchObject({ code: 'IDP_SETUP_SIGNUP', step: 'signup_settings' });
    expect(done.error?.message).not.toMatch(/config_layout/);
  });

  it('maps an unreadable user list to the same stable code', async () => {
    fresh();
    rig.idp.setup.signup.refuse = 'users_unreadable';
    const { done } = await setupOnce({ dryRun: false });
    expect(done.error).toMatchObject({ code: 'IDP_SETUP_SIGNUP', step: 'signup_settings' });
  });

  it('maps any other binding error to its stable AppError code', async () => {
    fresh();
    // The first failure is the preflight's, which reads again in the run.
    rig.idp.failNext('IDP_UPSTREAM', 'ensureSignupSettings');
    rig.idp.failNext('IDP_UPSTREAM', 'ensureSignupSettings');
    const { done } = await setupOnce({ dryRun: false });
    expect(done.error?.code).toMatch(/^IDP_[A-Z_]+$/);
    expect(done.error?.code).not.toBe('INTERNAL');
  });
});

describe('accept stays behind the same gate as Set up', () => {
  const body = { dryRun: false, acceptUnverified: 3 };

  it('needs a platform admin signed in with Polaris ID recently', async () => {
    const key = await makeApiKey(f());
    await expectProblem(await start(SETUP, 'POST', key.headers, body), 403, 'MISSING_SCOPE');
    expect((await start(SETUP, 'POST', {}, body)).status).toBe(401);
    await expectProblem(
      await start(SETUP, 'POST', (await admin(['user'])).headers, body),
      403,
      'FORBIDDEN',
    );
    await expectProblem(
      await start(SETUP, 'POST', (await admin(['admin', 'user'], 'magic_link')).headers, body),
      403,
      'IDP_SIGN_IN_REQUIRED',
    );
    const user = await makeUser(f());
    const old = await makeSession(f(), {
      userId: user.id,
      roles: ['admin', 'user'],
      authTime: rig.h.clock.now() - 3 * 3600_000,
    });
    await expectProblem(await start(SETUP, 'POST', old.headers, body), 403, 'STEP_UP_REQUIRED');
    expect(rig.queue.jobs).toEqual([]);
  });

  it('rejects a count that is not a whole number, and the old flag', async () => {
    const a = await admin();
    for (const bad of [
      { acceptUnverified: -1 },
      { acceptUnverified: 1.5 },
      { accept: ['unverified_users'] },
    ])
      expect((await start(SETUP, 'POST', a.headers, bad)).status).toBe(422);
  });
});

describe('the status response', () => {
  it('carries state, issues, signup and client', async () => {
    const a = await admin();
    const real = rig.idp.health.bind(rig.idp);
    rig.idp.health = async () => ({
      ...(await real()),
      unsafe: ['role_unplaced:console'],
      warnings: ['group_protected'],
      setupBlock: ['group_protected'],
    });
    const res = await rig.h.call('/api/v1/platform/idp', { headers: a.headers });
    const status = IdpStatusSchema.parse(await res.json());
    expect(status).toMatchObject({
      connected: true,
      state: 'ok',
      transport: 'service_binding',
      layout: 'v2',
      signup: { allowUserSignups: 'withToken', emailVerification: 'required' },
      client: { name: 'PassBook', restricted: false },
    });
    expect(status.setupBlock).toEqual(['group_protected']);
    expect(status.issues).toEqual(
      expect.arrayContaining([
        { code: 'role_unplaced', role: 'console', severity: 'warning', fix: 'setup' },
        { code: 'group_protected', role: null, severity: 'blocks_setup', fix: 'deploy' },
      ]),
    );
    expect(JSON.stringify(status)).not.toMatch(/client_secret|token_sha/);
  });

  it('says unreachable, and auth when the binding refuses the key', async () => {
    const a = await admin();
    rig.idp.failNext('IDP_UPSTREAM', 'health');
    const down = IdpStatusSchema.parse(
      await (await rig.h.call('/api/v1/platform/idp', { headers: a.headers })).json(),
    );
    expect(down).toMatchObject({
      connected: false,
      state: 'unreachable',
      signup: null,
      client: null,
    });
    rig.idp.failNext('IDP_AUTH', 'health');
    const auth = IdpStatusSchema.parse(
      await (await rig.h.call('/api/v1/platform/idp', { headers: a.headers })).json(),
    );
    expect(auth.state).toBe('auth');
  });
});
