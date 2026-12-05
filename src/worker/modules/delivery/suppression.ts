import { writeEvent } from '../../platform/analytics.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import type { AppEnv } from '../../platform/env.ts';
import { safeEqual, toHex } from '../../platform/ids.ts';
import { createLogger, type Logger } from '../../platform/log.ts';
import type { Mailer } from './mailer.ts';
import { recipientKey } from './recipient-key.ts';
import { findSuppression, type SuppressionScope } from './repo-suppression.ts';

const log = createLogger({ module: 'email-suppression' });
const encoder = new TextEncoder();
const MAC_LABEL = 'unsubscribe-link.v1';

/** Which suppression (platform, or this org's) blocks mail to `to`, or null. Org mail passes its orgId. */
export async function suppressionOf(
  env: AppEnv,
  orgId: string | null,
  to: string,
): Promise<SuppressionScope | null> {
  return findSuppression(env.DB, orgId, await recipientKey(env, to));
}

/** One skipped send: a log code and a count, never the address. */
export function noteSuppressed(
  env: Pick<AppEnv, 'EVENTS'>,
  orgId: string | null,
  scope: SuppressionScope,
  logger: Logger = log,
): void {
  logger.info('email.suppressed', { code: 'EMAIL_SUPPRESSED', orgId, scope });
  writeEvent(env, { event: 'email.suppressed', orgId, outcome: scope }, logger);
}

/** The deps mailer: a suppressed recipient is skipped before the provider is called. */
export function withSuppression(env: AppEnv, inner: Mailer): Mailer {
  return {
    async send(message) {
      const scope = await suppressionOf(env, message.orgId ?? null, message.to);
      if (scope) {
        noteSuppressed(env, message.orgId ?? null, scope);
        return { messageId: '', suppressed: true };
      }
      const result = await inner.send(message);
      // The provider's own list refused it: count it like ours.
      if (result.suppressed) noteSuppressed(env, message.orgId ?? null, 'platform');
      return result;
    },
  };
}

const macOf = async (env: object, orgId: string, key: string): Promise<string> => {
  const hmac = await derivedHmacKey(env, MAC_LABEL);
  const mac = await crypto.subtle.sign('HMAC', hmac, encoder.encode(`unsub|${orgId}|${key}`));
  return toHex(new Uint8Array(mac));
};

/** `<orgId>.<recipientKey>.<mac>`: signed, holds a digest and no address. */
export async function unsubscribeToken(env: object, orgId: string, to: string): Promise<string> {
  const key = await recipientKey(env, to);
  return `${orgId}.${key}.${await macOf(env, orgId, key)}`;
}

/** The org and recipient key a token names, or null when it is malformed or its signature fails. */
export async function readUnsubscribeToken(
  env: object,
  token: string,
): Promise<{ orgId: string; recipientKey: string } | null> {
  const [orgId, key, mac, extra] = token.split('.');
  if (!orgId || !key || !mac || extra !== undefined) return null;
  return (await safeEqual(mac, await macOf(env, orgId, key))) ? { orgId, recipientKey: key } : null;
}
