import { writeEvent } from '../../platform/analytics.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createLogger, type Logger } from '../../platform/log.ts';
import type { SuppressionScope } from './repo-suppression.ts';

const log = createLogger({ module: 'email-suppression' });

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
