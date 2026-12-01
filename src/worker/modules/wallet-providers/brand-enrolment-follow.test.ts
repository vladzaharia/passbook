// MI1-8c: the gate reads the instance's own enrolment, and a brand enrolment follows the org's.
import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jobGrant } from '../../platform/authority.ts';
import { systemClock } from '../../platform/clock.ts';
import { first, run as sql } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { followOrgEnrolment } from './brand-enrolment-follow.ts';
import { savePlatformCredential } from './credential-service.ts';
import { disableEnrolment, enableEnrolment, setEnrolmentSource } from './enrolment-service.ts';
import { newEnrolmentKeyColumns } from './enrolment-source-key.ts';
import { setWalletProvidersEnabledForTest, walletEnrolmentIssuesSql } from './provider-policy.ts';
import { brandRouteSql, releaseBrandId } from './repo-brand-route.ts';
import { commitEnrolmentStep, ENROLMENT_TABLES } from './repo-enrolments.ts';
import { addCheck } from './repo-wallet-credentials-test-fixtures.ts';
import { type Kit, kit } from './wallet-wa1b-test-fixtures.ts';

let k: Kit;
let undo: () => void;
beforeAll(async () => {
  k = await kit();
  undo = setWalletProvidersEnabledForTest(true);
}, 30_000);
afterAll(() => undo());

const issues = async (orgId: string, accountId: string | null) =>
  (
    await first<{ ok: number }>(
      env.DB,
      `SELECT ${walletEnrolmentIssuesSql('q.org_id', 'q.mode', 'q.provider', 'q.account_id')} AS ok
       FROM (SELECT ? AS org_id, 'test' AS mode, 'google' AS provider, ? AS account_id) q`,
      [orgId, accountId],
    )
  )?.ok;
const enabledAt = async (id: string) =>
  (
    await first<{ e: number | null }>(
      env.DB,
      'SELECT enabled_at AS e FROM wallet_provider_accounts WHERE id = ?',
      [id],
    )
  )?.e ?? null;

/** A Test-mode org enrolment on the platform source, checked, Off; and a brand enrolment on the same source. */
async function setup(name: string, orgOnFirst = false) {
  const admin = await k.admin('test');
  const saved = await savePlatformCredential(k.ctx, admin.auth, {
    mode: 'test',
    provider: 'google',
    expectedRevision: 0,
    credentials: k.google('777000444'),
  }).catch(async () => {
    const row = await first<{ id: string; revision: number }>(
      env.DB,
      "SELECT id, revision FROM wallet_credentials WHERE scope = 'platform' AND mode = 'test' AND provider = 'google' AND revoked_at IS NULL",
    );
    return { id: row?.id ?? '' };
  });
  const version = await first<{ v: string; h: string | null }>(
    env.DB,
    'SELECT current_version_id AS v, identity_hash AS h FROM wallet_credentials WHERE id = ?',
    [saved.id],
  );
  await addCheck(saved.id, version?.v ?? '');
  const org = await k.org();
  const m = await k.member(org.id, 'test');
  await setEnrolmentSource(k.ctx, m.auth, org.id, 'google', {
    source: 'platform',
    expectedRevision: 0,
  });
  if (orgOnFirst) await enableEnrolment(k.ctx, m.auth, org.id, 'google', { expectedRevision: 1 });
  const brandId = `b-${name}`;
  await sql(
    env.DB,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, '{}', 'active', 1, 1, 1)`,
    [brandId, org.id, name],
  );
  const seed = createJobContext(env as typeof k.env, 'test', { clock: systemClock });
  const accountId = seed.ids.id();
  const g = jobGrant(seed, {
    purpose: 'org_mode.job.wallet.credential_migrate',
    job: 'wallet-google-issuer',
    orgId: org.id,
    mode: 'test',
    tables: ENROLMENT_TABLES,
    codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
  });
  await commitEnrolmentStep(seed, g, {
    accountId,
    isNew: true,
    brandId,
    provider: 'google',
    expectedRevision: 0,
    revision: 1,
    event: {
      id: seed.ids.id(),
      kind: 'source',
      credentialId: saved.id,
      actor: { type: 'system', id: null },
    },
    set: {
      credential_source_id: saved.id,
      identity_hash: version?.h ?? null,
      enabled_at: null,
      ...(await newEnrolmentKeyColumns(seed, {
        id: accountId,
        orgId: org.id,
        mode: 'test',
        provider: 'google',
      })),
    },
  });
  return { org, m, brandAccount: accountId, sourceId: saved.id };
}

describe('brand enrolments', () => {
  it('turn On with the org enrolment, and a disabled org enrolment is not masked by an enabled brand one', async () => {
    const s = await setup('follow');
    // The org is Off: nothing follows.
    expect(await followOrgEnrolment(k.ctx, s.org.id)).toBe(0);
    expect(await enabledAt(s.brandAccount)).toBeNull();

    await enableEnrolment(k.ctx, s.m.auth, s.org.id, 'google', { expectedRevision: 1 });
    expect(await enabledAt(s.brandAccount)).not.toBeNull();
    expect(await issues(s.org.id, s.brandAccount)).toBe(1);
    expect(await issues(s.org.id, null)).toBe(1);

    await disableEnrolment(k.ctx, s.m.auth, s.org.id, 'google', { expectedRevision: 2 });
    // The brand row is still On, yet neither an org instance nor a brand instance issues.
    expect(await enabledAt(s.brandAccount)).not.toBeNull();
    expect(await issues(s.org.id, null)).toBe(0);
    expect(await issues(s.org.id, s.brandAccount)).toBe(0);
  });

  it('the system turns a brand On only while the org enrolment is On; the database refuses it otherwise', async () => {
    const s = await setup('refused');
    const job = createJobContext(env as typeof k.env, 'test', { clock: systemClock });
    const g = jobGrant(job, {
      purpose: 'org_mode.job.wallet.brand_enrolment_enable',
      job: 'wallet-brand-enrolment',
      orgId: s.org.id,
      mode: 'test',
      tables: ENROLMENT_TABLES,
      codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
    });
    const now = Date.now();
    await expect(
      commitEnrolmentStep(job, g, {
        accountId: s.brandAccount,
        isNew: false,
        provider: 'google',
        expectedRevision: 1,
        revision: 2,
        event: {
          id: k.ctx.ids.id(),
          kind: 'enable',
          credentialId: s.sourceId,
          actor: { type: 'system', id: null },
          createdAt: now,
        },
        set: { enabled_at: now },
      }),
    ).rejects.toThrow();
    expect(await enabledAt(s.brandAccount)).toBeNull();
    // A brand made after the org went On: the system job (after a passing source check) turns it On.
    const late = await setup('late', true);
    expect(await enabledAt(late.brandAccount)).toBeNull();
    expect(await followOrgEnrolment(job, late.org.id)).toBe(1);
    expect(await enabledAt(late.brandAccount)).not.toBeNull();
    expect(await followOrgEnrolment(job, late.org.id)).toBe(0);
  });

  it('an Off an admin chose stays Off, and the database refuses the system enable', async () => {
    const s = await setup('chose-off', true);
    // Followed On, then turned Off: a disable needs a row that is On (0317's account trigger).
    const job = createJobContext(env as typeof k.env, 'test', { clock: systemClock });
    expect(await followOrgEnrolment(job, s.org.id)).toBe(1);
    await step(s, 'disable', 2, 'org_mode.job.wallet.enrolment_disable');
    expect(await followOrgEnrolment(job, s.org.id)).toBe(0);
    expect(await enabledAt(s.brandAccount)).toBeNull();
    await expect(step(s, 'enable', 3)).rejects.toThrow();
    expect(await enabledAt(s.brandAccount)).toBeNull();
  });

  it('an archived brand stays Off', async () => {
    const s = await setup('archived', true);
    await sql(env.DB, "UPDATE brands SET status = 'archived' WHERE id = ?", ['b-archived']);
    const job = createJobContext(env as typeof k.env, 'test', { clock: systemClock });
    expect(await followOrgEnrolment(job, s.org.id)).toBe(0);
    await expect(step(s, 'enable', 1)).rejects.toThrow();
    expect(await enabledAt(s.brandAccount)).toBeNull();
  });
});

/** One enrolment step on the brand row, as the system: an enable under the follow purpose by default. */
async function step(
  s: Awaited<ReturnType<typeof setup>>,
  kind: 'enable' | 'disable',
  expectedRevision: number,
  purpose = 'org_mode.job.wallet.brand_enrolment_enable',
) {
  const job = createJobContext(env as typeof k.env, 'test', { clock: systemClock });
  const g = jobGrant(job, {
    purpose,
    job: 'wallet-brand-enrolment',
    orgId: s.org.id,
    mode: 'test',
    tables: ENROLMENT_TABLES,
    codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
  });
  const now = Date.now();
  const checkId =
    kind === 'enable' ? await addCheck(s.sourceId, await currentVersion(s.sourceId)) : null;
  await commitEnrolmentStep(job, g, {
    accountId: s.brandAccount,
    isNew: false,
    provider: 'google',
    expectedRevision,
    revision: expectedRevision + 1,
    event: {
      id: k.ctx.ids.id(),
      kind,
      credentialId: s.sourceId,
      ...(checkId ? { checkId } : {}),
      actor: { type: 'system', id: null },
      createdAt: now,
    },
    set: { enabled_at: kind === 'enable' ? now : null },
  });
}

const currentVersion = async (id: string) =>
  (
    await first<{ v: string }>(
      env.DB,
      'SELECT current_version_id AS v FROM wallet_credentials WHERE id = ?',
      [id],
    )
  )?.v ?? '';

const routes = async (accountId: string, passId: string) =>
  (
    await first<{ ok: number }>(
      env.DB,
      `SELECT ${brandRouteSql('i')} AS ok FROM (SELECT ? AS account_id, ? AS pass_id) i`,
      [accountId, passId],
    )
  )?.ok;

describe('routing by brand', () => {
  it("a candidate binds the release brand's enrolment only while it issues, else the org's", async () => {
    const s = await setup('route');
    const scope = { orgId: s.org.id, mode: 'test' as const, provider: 'google' };
    // Off: the brand's passes fall back to the org enrolment.
    expect(await releaseBrandId(env.DB, scope, 'b-route')).toBeNull();
    await enableEnrolment(k.ctx, s.m.auth, s.org.id, 'google', { expectedRevision: 1 });
    expect(await releaseBrandId(env.DB, scope, 'b-route')).toBe('b-route');
    expect(await releaseBrandId(env.DB, scope, null)).toBeNull();
    expect(await releaseBrandId(env.DB, { ...scope, provider: 'samsung' }, 'b-route')).toBeNull();
  });

  it('a brand enrolment takes no pass of another brand; the org enrolment takes any', async () => {
    const s = await setup('guard');
    await enableEnrolment(k.ctx, s.m.auth, s.org.id, 'google', { expectedRevision: 1 });
    const org = await first<{ id: string }>(
      env.DB,
      'SELECT id FROM wallet_provider_accounts WHERE org_id = ? AND brand_id IS NULL',
      [s.org.id],
    );
    expect(await routes(s.brandAccount, 'no-such-pass')).toBe(0);
    expect(await routes(org?.id ?? '', 'no-such-pass')).toBe(1);
  });
});
