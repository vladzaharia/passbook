import { jobGrant } from '../../platform/authority.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { newEnrolmentKeyColumns } from './enrolment-source-key.ts';
import type { CredentialRow } from './repo-credentials.ts';
import { commitEnrolmentStep, ENROLMENT_TABLES, findEnrolment } from './repo-enrolments.ts';

/**
 * A brand's Live Google enrolment, made with its issuer: its own account id (so its own callback URL), its own
 * HMAC key, and the brand issuer as source. It starts Off: the database lets only an enable grant turn an
 * enrolment on, and that needs a fresh check of the source.
 */
export async function createBrandEnrolment(
  ctx: ServiceContext,
  input: { orgId: string; brandId: string; credential: CredentialRow },
): Promise<void> {
  const { orgId, brandId, credential } = input;
  const row = await findEnrolment(ctx.env.DB, orgId, 'live', 'google', brandId);
  if (row?.credential_source_id) return;
  const accountId = row?.id ?? ctx.ids.id();
  const revision = row?.enrolment_revision ?? 0;
  const ownKey = row?.has_hmac
    ? {}
    : await newEnrolmentKeyColumns(ctx, { id: accountId, orgId, mode: 'live', provider: 'google' });
  const g = jobGrant(ctx, {
    purpose: 'org_mode.job.wallet.credential_migrate',
    job: 'wallet-google-issuer',
    orgId,
    mode: 'live',
    tables: ENROLMENT_TABLES,
    codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
  });
  await commitEnrolmentStep(ctx, g, {
    accountId,
    isNew: row === null,
    brandId,
    provider: 'google',
    expectedRevision: revision,
    revision: revision + 1,
    event: {
      id: ctx.ids.id(),
      kind: 'source',
      credentialId: credential.id,
      actor: { type: 'system', id: null },
    },
    set: {
      credential_source_id: credential.id,
      identity_hash: credential.identity_hash,
      enabled_at: null,
      ...ownKey,
    },
  });
}
