import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parseStoredPassJson } from '../passes/detail.ts';
import type { Pass } from '../passes/repo.ts';
import { canPresent } from './presentation.ts';
import { passJsonAtVersion } from './repo.ts';

/** The pass file follows the page: a pass the page would not present is not served either. */
export async function assertPresentable(ctx: ServiceContext, pass: Pass): Promise<void> {
  const raw = await passJsonAtVersion(ctx.env.DB, pass.id, pass.version);
  const json = raw ? parseStoredPassJson(raw) : null;
  if (!json || !canPresent(pass, json, ctx.clock.now())) {
    throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  }
}
