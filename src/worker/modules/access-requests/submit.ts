import type { AccessRequest } from '../../../shared/contracts/access-request.ts';
import { ACCESS_COPY } from '../../../shared/copy/access.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { upsertRequest } from './repo-submit.ts';

/** Stores one Request access post; a store failure is a 503, never a success. */
export async function storeRequest(ctx: ServiceContext, request: AccessRequest) {
  try {
    return await upsertRequest(ctx.env.DB, ctx.ids.id(), request, ctx.clock.now());
  } catch (error) {
    // The driver's text can echo the row; only the code and the error kind are logged.
    ctx.log.error('access.store_failed', {
      code: 'ACCESS_STORE_FAILED',
      kind: classifyD1Error(error)?.kind ?? 'unknown',
    });
    throw new UnavailableError(ACCESS_COPY.unavailable, 'ACCESS_STORE_UNAVAILABLE');
  }
}
