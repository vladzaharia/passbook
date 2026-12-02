// WP2 (0450): the database lets the system name a platform source for a row's first event and turn that row On,
// under the job purpose, and nothing else.
import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jobGrant } from '../../platform/authority.ts';
import { systemClock } from '../../platform/clock.ts';
import { first, type SqlValue, run as sql } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { saveOrgCredential, savePlatformCredential } from './credential-service.ts';
import { disableEnrolment, enableEnrolment, setEnrolmentSource } from './enrolment-service.ts';
import { newEnrolmentKeyColumns } from './enrolment-source-key.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { defaultEnableCandidates } from './repo-enrolment-default.ts';
import { commitEnrolmentStep, ENROLMENT_TABLES } from './repo-enrolments.ts';
import { addCheck, credential, granted } from './repo-wallet-credentials-test-fixtures.ts';
import { receiptSeeder } from './repo-wallet-enrolments-test-fixtures.ts';
import { type Kit, kit, type Mode } from './wallet-wa1b-test-fixtures.ts';

const PURPOSE = 'org_mode.job.wallet.enrolment_default';
let k: Kit;
let undo: () => void;
beforeAll(async () => {
  k = await kit();
  undo = setWalletProvidersEnabledForTest(true);
}, 30_000);
afterAll(() => undo());

const one = async <T>(q: string, args: SqlValue[]) => (await first<T>(env.DB, q, args)) as T;
const enabledAt = async (id: string) =>
  (
    await one<{ e: number | null }>(
      'SELECT enabled_at AS e FROM wallet_provider_accounts WHERE id = ?',
      [id],
    )
  ).e;
const currentVersion = async (id: string) =>
  (
    await one<{ v: string }>(
      'SELECT current_version_id AS v FROM wallet_credentials WHERE id = ?',
      [id],
    )
  ).v;

/** A checked platform Google credential for the mode (one per mode is reused across tests). */
async function platform(mode: Mode) {
  const admin = await k.admin(mode);
  const saved = await savePlatformCredential(k.ctx, admin.auth, {
    mode,
    provider: 'google',
    expectedRevision: 0,
    credentials: k.google('777000555'),
  }).catch(async () => ({
    id: (
      await one<{ id: string }>(
        "SELECT id FROM wallet_credentials WHERE scope = 'platform' AND mode = ? AND provider = 'google' AND revoked_at IS NULL",
        [mode],
      )
    ).id,
  }));
  await addCheck(saved.id, await currentVersion(saved.id));
  return saved.id;
}

const job = () => createJobContext(env as typeof k.env, 'test', { clock: systemClock });

interface Move {
  orgId: string;
  mode: Mode;
  accountId: string;
  purpose?: string;
  isNew?: boolean;
  brandId?: string | null;
  kind: 'source' | 'enable' | 'disable';
  from: number;
  credentialId: string;
  reason?: string;
  actor?: 'system' | 'user';
}

/** One enrolment step as a job; a source step carries the source columns, an enable step the stamp. */
async function move(m: Move) {
  const ctx = job();
  const g = jobGrant(ctx, {
    purpose: m.purpose ?? PURPOSE,
    job: 'wallet-enrolment-default',
    orgId: m.orgId,
    mode: m.mode,
    tables: ENROLMENT_TABLES,
    codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
  });
  const now = Date.now();
  const checkId =
    m.kind === 'enable'
      ? await addCheck(m.credentialId, await currentVersion(m.credentialId))
      : null;
  const set =
    m.kind === 'source'
      ? {
          credential_source_id: m.credentialId,
          identity_hash: (
            await one<{ h: string | null }>(
              'SELECT identity_hash AS h FROM wallet_credentials WHERE id = ?',
              [m.credentialId],
            )
          ).h,
          enabled_at: null,
          ...(await newEnrolmentKeyColumns(ctx, {
            id: m.accountId,
            orgId: m.orgId,
            mode: m.mode,
            provider: 'google',
          })),
        }
      : { enabled_at: m.kind === 'enable' ? now : null };
  await commitEnrolmentStep(ctx, g, {
    accountId: m.accountId,
    isNew: m.isNew ?? false,
    ...(m.brandId ? { brandId: m.brandId } : {}),
    provider: 'google',
    expectedRevision: m.from,
    revision: m.from + 1,
    event: {
      id: ctx.ids.id(),
      kind: m.kind,
      credentialId: m.credentialId,
      ...(checkId ? { checkId } : {}),
      ...(m.reason === undefined ? {} : { reason: m.reason }),
      actor: { type: m.actor ?? 'system', id: null },
      createdAt: now,
    },
    set,
  });
}

const newSource = (orgId: string, mode: Mode, credentialId: string, over: Partial<Move> = {}) =>
  move({
    orgId,
    mode,
    accountId: k.ctx.ids.id(),
    isNew: true,
    kind: 'source',
    from: 0,
    credentialId,
    reason: 'default',
    ...over,
  });

const orgRow = async (orgId: string, mode: Mode) =>
  (
    await one<{ id: string }>(
      'SELECT id FROM wallet_provider_accounts WHERE org_id = ? AND mode = ? AND brand_id IS NULL',
      [orgId, mode],
    )
  ).id;

async function defaultRow(mode: Mode = 'test') {
  const credentialId = await platform(mode);
  const org = await k.org();
  const accountId = k.ctx.ids.id();
  await newSource(org.id, mode, credentialId, { accountId });
  return { org, credentialId, accountId };
}

describe('the default purpose', () => {
  it('names a platform source as a first event, then turns the row On', async () => {
    const r = await defaultRow();
    expect(await enabledAt(r.accountId)).toBeNull();
    await move({
      orgId: r.org.id,
      mode: 'test',
      accountId: r.accountId,
      kind: 'enable',
      from: 1,
      credentialId: r.credentialId,
    });
    expect(await enabledAt(r.accountId)).not.toBeNull();
  });

  it('needs the default reason and a system actor', async () => {
    const credentialId = await platform('test');
    const org = await k.org();
    await expect(newSource(org.id, 'test', credentialId, { reason: 'other' })).rejects.toThrow();
    await expect(newSource(org.id, 'test', credentialId, { actor: 'user' })).rejects.toThrow();
    expect(
      await first(env.DB, 'SELECT 1 FROM wallet_provider_accounts WHERE org_id = ?', [org.id]),
    ).toBeNull();
  });

  it('cannot source a row that already has an event', async () => {
    const r = await defaultRow();
    await expect(
      move({
        orgId: r.org.id,
        mode: 'test',
        accountId: r.accountId,
        kind: 'source',
        from: 1,
        credentialId: r.credentialId,
        reason: 'default',
      }),
    ).rejects.toThrow();
    expect(await orgRow(r.org.id, 'test')).toBe(r.accountId);
  });

  it('cannot source from an org-scope credential', async () => {
    const org = await k.org();
    const own = await credential({ scope: 'org', orgId: org.id, mode: 'test' });
    await expect(newSource(org.id, 'test', own.id)).rejects.toThrow();
  });

  it('cannot source or enable a brand row', async () => {
    const credentialId = await platform('test');
    const org = await k.org();
    await sql(
      env.DB,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES (?, ?, 'b', '{}', 'active', 1, 1, 1)`,
      [`b-${org.id}`, org.id],
    );
    const brandId = `b-${org.id}`;
    const accountId = k.ctx.ids.id();
    await expect(newSource(org.id, 'test', credentialId, { accountId, brandId })).rejects.toThrow();
    // A brand row sourced under the migrate purpose is still not the job's to enable.
    await move({
      orgId: org.id,
      mode: 'test',
      accountId,
      isNew: true,
      brandId,
      kind: 'source',
      from: 0,
      credentialId,
      purpose: 'org_mode.job.wallet.credential_migrate',
      reason: undefined,
    });
    await expect(
      move({ orgId: org.id, mode: 'test', accountId, kind: 'enable', from: 1, credentialId }),
    ).rejects.toThrow();
    expect(await enabledAt(accountId)).toBeNull();
  });

  it('cannot enable a row with a user source event', async () => {
    await platform('test');
    const org = await k.org();
    const m = await k.member(org.id, 'test');
    await setEnrolmentSource(k.ctx, m.auth, org.id, 'google', {
      source: 'platform',
      expectedRevision: 0,
    });
    const accountId = await orgRow(org.id, 'test');
    const source = (
      await one<{ c: string }>(
        'SELECT credential_source_id AS c FROM wallet_provider_accounts WHERE id = ?',
        [accountId],
      )
    ).c;
    await expect(
      move({
        orgId: org.id,
        mode: 'test',
        accountId,
        kind: 'enable',
        from: 1,
        credentialId: source,
      }),
    ).rejects.toThrow();
    expect(await enabledAt(accountId)).toBeNull();
  });

  it('a system source event with no reason disqualifies the row, in the trigger and the read', async () => {
    const credentialId = await platform('test');
    const control = await defaultRow();
    const org = await k.org();
    const accountId = k.ctx.ids.id();
    await newSource(org.id, 'test', credentialId, {
      accountId,
      reason: undefined,
      purpose: 'org_mode.job.wallet.credential_migrate',
    });
    await expect(
      move({ orgId: org.id, mode: 'test', accountId, kind: 'enable', from: 1, credentialId }),
    ).rejects.toThrow();
    expect(await enabledAt(accountId)).toBeNull();
    const listed = (
      await defaultEnableCandidates(env.DB, 'google', 'test', credentialId, 0, 1000, '')
    ).map((r) => r.org_id);
    expect(listed).toContain(control.org.id);
    expect(listed).not.toContain(org.id);
  });

  it('cannot enable a row after a disable', async () => {
    const r = await defaultRow();
    await move({
      orgId: r.org.id,
      mode: 'test',
      accountId: r.accountId,
      kind: 'enable',
      from: 1,
      credentialId: r.credentialId,
    });
    const m = await k.member(r.org.id, 'test');
    await disableEnrolment(k.ctx, m.auth, r.org.id, 'google', { expectedRevision: 2 });
    expect(await enabledAt(r.accountId)).toBeNull();
    await expect(
      move({
        orgId: r.org.id,
        mode: 'test',
        accountId: r.accountId,
        kind: 'enable',
        from: 3,
        credentialId: r.credentialId,
      }),
    ).rejects.toThrow();
    expect(await enabledAt(r.accountId)).toBeNull();
  });

  it('cannot write a revoke', async () => {
    const r = await defaultRow();
    const id = k.ctx.ids.id();
    await expect(
      granted(
        {
          purpose: PURPOSE,
          principal: 'system:wallet-enrolment-default',
          orgId: r.org.id,
          mode: 'test',
        },
        [
          env.DB.prepare(
            `INSERT INTO wallet_enrolment_events (id, account_id, provider, enrolment_revision, kind, reason, actor_type, request_id)
           VALUES (?, ?, 'google', 2, 'revoke', 'default', 'system', 'r')`,
          ).bind(id, r.accountId),
        ],
      ),
    ).rejects.toThrow();
  });

  it('is refused for a principal that is not a system job', async () => {
    const r = await defaultRow();
    await expect(
      granted({ purpose: PURPOSE, principal: 'user:someone', orgId: r.org.id, mode: 'test' }, []),
    ).rejects.toThrow();
  });

  it('Live: the row is created Off and its enable still needs a Test round trip', async () => {
    await platform('live');
    const r = await defaultRow('live');
    await expect(
      move({
        orgId: r.org.id,
        mode: 'live',
        accountId: r.accountId,
        kind: 'enable',
        from: 1,
        credentialId: r.credentialId,
      }),
    ).rejects.toThrow();
    expect(await enabledAt(r.accountId)).toBeNull();
  });
});

describe('around a default row', () => {
  it("Live: another org's Test receipt does not let the row enable", async () => {
    await platform('test');
    const other = await defaultRow('test');
    await receiptSeeder(k.f, other.org.id).google(
      { id: other.accountId, orgId: other.org.id, mode: 'test', provider: 'google' },
      Date.now(),
    );
    await platform('live');
    const r = await defaultRow('live');
    await expect(
      move({
        orgId: r.org.id,
        mode: 'live',
        accountId: r.accountId,
        kind: 'enable',
        from: 1,
        credentialId: r.credentialId,
      }),
    ).rejects.toThrow();
    expect(await enabledAt(r.accountId)).toBeNull();
  });

  it('an org user can still name their own source on a default row', async () => {
    const r = await defaultRow();
    const m = await k.member(r.org.id, 'test');
    // Naming the same platform source again is no change, and 0424 refuses a source event without one.
    await expect(
      setEnrolmentSource(k.ctx, m.auth, r.org.id, 'google', {
        source: 'platform',
        expectedRevision: 1,
      }),
    ).rejects.toThrow(/changed/);
    await saveOrgCredential(k.ctx, m.auth, r.org.id, {
      provider: 'google',
      expectedRevision: 0,
      credentials: k.google('888000111'),
    });
    await setEnrolmentSource(k.ctx, m.auth, r.org.id, 'google', {
      source: 'org',
      expectedRevision: 1,
    });
    expect(
      (
        await one<{ n: number }>(
          'SELECT COUNT(*) AS n FROM wallet_enrolment_events WHERE account_id = ?',
          [r.accountId],
        )
      ).n,
    ).toBe(2);
  });
});

describe('the paths 0425 kept', () => {
  it('request source, enable and disable still commit', async () => {
    await platform('test');
    const org = await k.org();
    const m = await k.member(org.id, 'test');
    await setEnrolmentSource(k.ctx, m.auth, org.id, 'google', {
      source: 'platform',
      expectedRevision: 0,
    });
    await enableEnrolment(k.ctx, m.auth, org.id, 'google', { expectedRevision: 1 });
    expect(await enabledAt(await orgRow(org.id, 'test'))).not.toBeNull();
    await disableEnrolment(k.ctx, m.auth, org.id, 'google', { expectedRevision: 2 });
    expect(await enabledAt(await orgRow(org.id, 'test'))).toBeNull();
  });
});
