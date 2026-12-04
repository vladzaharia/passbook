// Default wallet enrolment: every eligible org gets an org-level enrolment on the platform's checked credential, Off
// until it may turn On. Test turns On at once; Live is created Off and stays Off: an admin turns it On. The job
// touches only a row whose whole history is its own source event (the migration's trigger enforces the same rule).
import { jobGrant } from '../../platform/authority.ts';
import { entitled } from '../../platform/authority-entitled.ts';
import { AppError } from '../../platform/errors-core.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { followOrgEnrolment } from './brand-enrolment-follow.ts';
import { planEnable } from './enrolment-service.ts';
import { newEnrolmentKeyColumns } from './enrolment-source-key.ts';
import type { WalletProvider } from './instance-types.ts';
import { walletProviderReleaseState } from './provider-policy.ts';
import { findActiveCredential } from './repo-credentials.ts';
import { defaultCreateCandidates, defaultEnableCandidates } from './repo-enrolment-default.ts';
import { commitEnrolmentStep, ENROLMENT_TABLES, freshCheckId } from './repo-enrolments.ts';

type Mode = 'live' | 'test';
type Credential = NonNullable<Awaited<ReturnType<typeof findActiveCredential>>>;

const PURPOSE = 'org_mode.job.wallet.enrolment_default';
/** Providers walked in order; one that is not released, or has no checked platform credential, drops out. */
const PROVIDERS: readonly WalletProvider[] = ['google', 'samsung'];
const MODES: readonly Mode[] = ['test', 'live'];
/** Multiplicative hash of the injected clock: each tick starts its candidate reads at another point of the id space. */
const ROTATION_STEP = 0x9e3779b97f4an;
const rotationPoint = (now: number) =>
  ((BigInt(Math.floor(now)) * ROTATION_STEP) % (1n << 48n)).toString(16).padStart(12, '0');

/** Candidates read per provider, mode and phase, and orgs attempted per provider, mode and phase, per tick. */
export const DEFAULT_ENROLMENT_READ_LIMIT = 50;
export const DEFAULT_ENROLMENT_COMMIT_LIMIT = 10;

const grantFor = (ctx: ServiceContext, orgId: string, provider: WalletProvider, mode: Mode) =>
  jobGrant(ctx, {
    purpose: PURPOSE,
    job: 'wallet-enrolment-default',
    orgId,
    mode,
    tables: ENROLMENT_TABLES,
    checks: [entitled(`wallet.${provider}`)],
    codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
  });

async function channelBlocked(ctx: ServiceContext, orgId: string, provider: WalletProvider) {
  return (await getOrgSettings(ctx, orgId))['channels.blocked'].includes(provider);
}

/** Turns a waiting row On when every prerequisite holds. False when one does not (expected: the next tick retries). */
async function enableDefault(
  ctx: ServiceContext,
  orgId: string,
  provider: WalletProvider,
  mode: Mode,
  revision: number,
): Promise<boolean> {
  if (await channelBlocked(ctx, orgId, provider)) return false;
  let plan: Awaited<ReturnType<typeof planEnable>>;
  try {
    plan = await planEnable(ctx, orgId, mode, provider, revision);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.info('wallet.enrolment_default_waiting', { orgId, provider, mode, code: error.code });
    return false;
  }
  await commitEnrolmentStep(
    ctx,
    grantFor(ctx, orgId, provider, mode),
    plan.build({ type: 'system', id: null }),
  );
  if (provider === 'google') await followOrgEnrolment(ctx, orgId);
  ctx.log.info('wallet.enrolment_default_enabled', { orgId, provider, mode });
  return true;
}

/** Creates the org row with its own callback key and the platform source, Off; in Test, turns it On straight away. */
async function createDefault(
  ctx: ServiceContext,
  orgId: string,
  provider: WalletProvider,
  mode: Mode,
  source: Credential,
): Promise<boolean> {
  if (await channelBlocked(ctx, orgId, provider)) return false;
  const accountId = ctx.ids.id();
  const ownKey =
    provider === 'google'
      ? await newEnrolmentKeyColumns(ctx, { id: accountId, orgId, mode, provider })
      : {};
  await commitEnrolmentStep(ctx, grantFor(ctx, orgId, provider, mode), {
    accountId,
    isNew: true,
    brandId: null,
    provider,
    expectedRevision: 0,
    revision: 1,
    event: {
      id: ctx.ids.id(),
      kind: 'source',
      credentialId: source.id,
      reason: 'default',
      actor: { type: 'system', id: null },
    },
    set: {
      credential_source_id: source.id,
      identity_hash: source.identity_hash,
      enabled_at: null,
      ...ownKey,
    },
  });
  ctx.log.info('wallet.enrolment_default_created', { orgId, provider, mode });
  // Live stays Off by design: the job never enables it.
  if (mode === 'test') {
    try {
      await enableDefault(ctx, orgId, provider, mode, 1);
    } catch (error) {
      // The create is committed; the next tick retries the enable.
      ctx.log.error('wallet.enrolment_default_enable_failed', {
        orgId,
        provider,
        mode,
        code: error instanceof AppError ? error.code : 'WALLET_ENROLMENT_DEFAULT_ENABLE_FAILED',
      });
    }
  }
  return true;
}

async function sweepPair(ctx: ServiceContext, provider: WalletProvider, mode: Mode) {
  if (walletProviderReleaseState(provider, mode) !== 'released') return;
  const db = ctx.env.DB;
  const source = await findActiveCredential(db, null, mode, provider, null);
  if (!source?.current_version_id) return;
  const now = ctx.clock.now();
  if ((await freshCheckId(db, source.id, source.current_version_id, now)) === null) return;
  let attempts = 0;
  const pivot = rotationPoint(now);
  const attempt = async (orgId: string, step: () => Promise<boolean | undefined>) => {
    attempts++;
    try {
      await step();
    } catch (error) {
      ctx.log.error('wallet.enrolment_default_failed', {
        orgId,
        provider,
        mode,
        code: error instanceof AppError ? error.code : 'WALLET_ENROLMENT_DEFAULT_FAILED',
      });
    }
  };
  for (const c of await defaultCreateCandidates(
    db,
    provider,
    mode,
    DEFAULT_ENROLMENT_READ_LIMIT,
    pivot,
  )) {
    if (attempts >= DEFAULT_ENROLMENT_COMMIT_LIMIT) return;
    await attempt(c.org_id, () => createDefault(ctx, c.org_id, provider, mode, source));
  }
  // Live rows are never enabled by the job. Each phase has its own budget, so orgs that keep failing to create never
  // starve the rows waiting to turn On.
  if (mode === 'live') return;
  attempts = 0;
  const waiting = await defaultEnableCandidates(
    db,
    provider,
    mode,
    source.id,
    now - 86_400_000,
    DEFAULT_ENROLMENT_READ_LIMIT,
    pivot,
  );
  for (const c of waiting) {
    if (attempts >= DEFAULT_ENROLMENT_COMMIT_LIMIT) return;
    await attempt(c.org_id, () =>
      enableDefault(ctx, c.org_id, provider, mode, c.enrolment_revision),
    );
  }
}

/** The minute cron hook: one pass over every released provider and mode with a checked platform credential. */
export async function sweepDefaultEnrolments(ctx: ServiceContext): Promise<void> {
  for (const provider of PROVIDERS) for (const mode of MODES) await sweepPair(ctx, provider, mode);
}
