import type { Clock } from '../../platform/clock.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createDetachedContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { breakglassSessionLive } from './breakglass-live.ts';
import { bumpCounter } from './repo-magic.ts';
import * as repo from './repo-sessions.ts';

const HOUR = 3_600_000;
/** A stale tab retries on every request, so a session gets few rows an hour. */
const REFUSED_ROWS_PER_HOUR = 5;

/**
 * A `session.refused` row for a cookie that names a real session which may no longer act (revoked, expired, its
 * user disabled, or a break-glass session after break-glass was turned off). The caller still gets the same 401.
 * Capped per session an hour; never throws.
 */
export async function auditSessionRefusal(
  env: AppEnv,
  clock: Clock,
  idHash: string,
  ipPrefix: string | null = null,
): Promise<void> {
  const ctx = createDetachedContext(env, { clock });
  try {
    const row = await repo.getSession(env.DB, idHash);
    if (!row) return;
    const now = clock.now();
    // Ending break-glass revokes its rows, so a revoked break-glass session is named for the switch first.
    const bgOff =
      row.amr === 'breakglass' && !(await breakglassSessionLive(env, row.created_at, now));
    const reason =
      bgOff && row.user_status === 'active'
        ? 'breakglass_off'
        : row.revoked_at !== null
          ? 'revoked'
          : row.user_status !== 'active'
            ? 'user_disabled'
            : now >= row.expires_at || now >= row.idle_expires_at
              ? 'expired'
              : null;
    if (reason === null) return;
    const counter = `audit:session_refused:${idHash.slice(0, 16)}`;
    const n = await bumpCounter(env.DB, counter, now - (now % HOUR));
    if (n > REFUSED_ROWS_PER_HOUR) return;
    await recordAudit(ctx, {
      actorType: 'user',
      actorId: row.user_id,
      action: 'session.refused',
      ipPrefix,
      detail: { reason },
    });
  } catch (error) {
    ctx.log.warn('session.refused_audit_failed', { code: 'SESSION_REFUSED_AUDIT', error });
  }
}
