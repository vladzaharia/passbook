import type { ServiceContext } from '../../platform/service-context.ts';
import type { DisabledEndpoint } from './repo-delivery-read.ts';

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid';
  }
};

type Disable = (db: D1Database, e: DisabledEndpoint, now: number, host: string) => Promise<boolean>;

/**
 * Disables the given endpoints, each in one batch with its cancel and audit row. The caller passes
 * `disableEndpoint`: only deliver, dispatch, jobs and kick may import the delivery state.
 */
export async function finalizeDisabled(
  ctx: ServiceContext,
  overdue: readonly DisabledEndpoint[],
  disable: Disable,
): Promise<string[]> {
  const done: string[] = [];
  for (const e of overdue) {
    const host = hostOf(e.url);
    if (!(await disable(ctx.env.DB, e, ctx.clock.now(), host))) continue;
    done.push(e.endpointId);
    ctx.log.warn('webhooks.endpoint_disabled', {
      orgId: e.orgId,
      endpointId: e.endpointId,
      host,
      code: 'WEBHOOK_ENDPOINT_DISABLED',
    });
  }
  return done;
}
