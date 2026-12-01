// An org on the platform Google issuer with a brand that has its own managed issuer, a pass under that brand and a
// released instance on the brand's account (and one on the org's), built on the offer kit.
import { env } from 'cloudflare:workers';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { systemClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { followOrgEnrolment } from './brand-enrolment-follow.ts';
import { requestManagedIssuer } from './google-managed-service.ts';
import { installGoogleStub, withQueue } from './google-managed-test-fixtures.ts';
import { runManagedIssuer } from './issuer-provision.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { type Cred, verify } from './repo-wallet-credentials-test-fixtures.ts';
import {
  dropInsertGuards,
  enrol,
  platformSource,
  seedInstance,
  verificationOf,
} from './wallet-roundtrip-test-fixtures.ts';

export interface Acct {
  id: string;
  revision: number;
}

const accountOf = async (orgId: string, brandId: string | null): Promise<Acct> => {
  const row = await first<{ id: string; revision: number }>(
    env.DB,
    `SELECT id, enrolment_revision AS revision FROM wallet_provider_accounts
     WHERE org_id = ? AND mode = 'live' AND provider = 'google' AND brand_id IS ?`,
    [orgId, brandId],
  );
  if (!row) throw new Error('account');
  return row;
};

export async function brandWorld() {
  const f = await setupWalletOfferKit({ google: 'absent', samsung: 'absent' });
  const orgId = f.pass.orgId;
  const issuer = `10${Date.now()}${Math.floor(Math.random() * 1e3)}`;
  const stub = installGoogleStub();
  stub.issuers.set(issuer, 'PassBook');
  const platform = await platformSource(f, 'live', issuer);
  const org = await enrol(f, orgId, 'live', platform, false);
  await withoutTrigger(env.DB, 'wallet_enrolments_enable_round_trip', () =>
    withoutTrigger(env.DB, 'wallet_enrolments_enable_check', () =>
      withoutTrigger(env.DB, 'wallet_enrolments_step', () =>
        run(env.DB, 'UPDATE wallet_provider_accounts SET enabled_at = 1 WHERE id = ?', [
          org.accountId,
        ]),
      ),
    ),
  );
  const { env: queued } = withQueue(f.kit.env);
  const jobCtx = createJobContext(queued as typeof f.kit.env, 'test', { clock: systemClock });

  let generations = 0;

  /** A brand with its own managed issuer, its enrolment following the org's. */
  async function addBrand(brandId: string) {
    const now = Date.now();
    await run(
      env.DB,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES (?, ?, ?, '{}', 'active', 1, ?, ?)`,
      [brandId, orgId, brandId, now, now],
    );
    const started = await requestManagedIssuer(f.kit.ctx, org.auth, orgId, brandId);
    await runManagedIssuer(jobCtx, started.runId);
    const bc = await first<{ id: string; v: string }>(
      env.DB,
      'SELECT id, current_version_id AS v FROM wallet_credentials WHERE org_id = ? AND brand_id = ? AND revoked_at IS NULL',
      [orgId, brandId],
    );
    await verify({ id: bc?.id ?? '', versionId: bc?.v ?? '' } as Cred);
    await withoutTrigger(env.DB, 'wallet_enrolments_enable_round_trip', () =>
      followOrgEnrolment(jobCtx, orgId),
    );
    return accountOf(orgId, brandId);
  }

  /** The pass under `brandId`, released and active on `account`. */
  async function issue(brandId: string | null, account: Acct) {
    // Releases of one template share a generation counter.
    const generation = ++generations;
    const pass = brandId
      ? await f.kit.pass({ holderEmail: `h${generation}@example.test` })
      : f.pass;
    if (brandId)
      await withoutTrigger(env.DB, 'passes_brand_immutable', () =>
        run(env.DB, 'UPDATE passes SET brand_id = ? WHERE id = ?', [brandId, pass.id]),
      );
    const verification = await verificationOf(f, orgId, 'live', {
      accountId: account.id,
      revision: account.revision,
    });
    await dropInsertGuards(env.DB);
    const seeded = await seedInstance(
      f,
      pass,
      { accountId: account.id, revision: account.revision },
      verification,
      generation,
    );
    return { pass, seeded, verification };
  }

  return { f, orgId, org, jobCtx, orgAccount: await accountOf(orgId, null), addBrand, issue };
}
