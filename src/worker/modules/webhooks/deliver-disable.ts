import type { ServiceContext } from '../../platform/service-context.ts';
import type { DisabledEndpoint } from './repo-delivery-read.ts';
import { disableEndpoint } from './repo-delivery-state.ts';

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid';
  }
};

/** Disables the given endpoints, each in one batch with its cancel and audit row. */
export async function finalizeDisabled(
  ctx: ServiceContext,
  overdue: readonly DisabledEndpoint[],
): Promise<string[]> {
  const done: string[] = [];
  for (const e of overdue) {
    const host = hostOf(e.url);
    if (!(await disableEndpoint(ctx.env.DB, e, ctx.clock.now(), host))) continue;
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
