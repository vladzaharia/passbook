import { z } from 'zod';
import type { GoogleWalletCredentials } from '../../../shared/contracts/wallet-providers.ts';
import { envString } from '../../platform/env.ts';
import { UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { validateGoogleAccount } from './google-credentials.ts';
import { IAM_SCOPE } from './google-iam.ts';
import { managedDeps } from './google-managed-deps.ts';
import { getGoogleAccessToken } from './google-oauth.ts';

const RotatorSchema = z.strictObject({
  serviceAccountEmail: z
    .string()
    .max(254)
    .regex(/^[A-Za-z0-9_.%+-]+@[A-Za-z0-9.-]+\.gserviceaccount\.com$/i),
  privateKeyPem: z
    .string()
    .max(32768)
    .regex(
      /^-----BEGIN PRIVATE KEY-----(?:\r?\n[A-Za-z0-9+/=]+)+\r?\n-----END PRIVATE KEY-----\r?\n?$/,
    ),
});

function parseRotator(raw: string): z.infer<typeof RotatorSchema> | null {
  try {
    return RotatorSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** `GOOGLE_KEY_ROTATOR_CREDENTIALS`: not set, a well-formed rotator identity, or set but unusable. */
export function keyRotatorState(env: object): 'unset' | 'valid' | 'malformed' {
  const raw = envString(env, 'GOOGLE_KEY_ROTATOR_CREDENTIALS')?.trim();
  if (!raw) return 'unset';
  return parseRotator(raw) ? 'valid' : 'malformed';
}

/**
 * An IAM-scope token for service account key operations (never cached). The rotator identity when its secret is
 * set, so the Wallet service account needs no IAM role on itself; otherwise the Wallet service account's own key.
 */
export async function iamToken(
  ctx: ServiceContext,
  credentials: GoogleWalletCredentials,
): Promise<string> {
  const raw = envString(ctx.env, 'GOOGLE_KEY_ROTATOR_CREDENTIALS')?.trim();
  let signer: GoogleWalletCredentials = credentials;
  if (raw) {
    const parsed = parseRotator(raw);
    if (!parsed) {
      ctx.log.error('wallet.key_rotator_invalid', { code: 'WALLET_KEY_ROTATOR_INVALID' });
      throw new UnavailableError('The key rotator credential is invalid.');
    }
    signer = { ...credentials, ...parsed };
  }
  const { accessToken } = await getGoogleAccessToken(await validateGoogleAccount(signer), {
    issuedAt: Math.floor(ctx.clock.now() / 1000),
    fetcher: managedDeps().fetcher(),
    scope: IAM_SCOPE,
  });
  return accessToken;
}

/** The key alert: error log with a stable code, then an email to the platform admins (best effort). */
export async function keyAlert(
  ctx: ServiceContext,
  code: string,
  subject: string,
  text: string,
): Promise<void> {
  ctx.log.error('wallet.key_alert', { code });
  await emailPlatformAdmins(ctx, subject, text);
}
