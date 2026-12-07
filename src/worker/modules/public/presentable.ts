import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo.ts';
import { readStoredPassJson } from '../passes/stored-pass-json.ts';
import { canPresent } from './presentation.ts';
import { passJsonAtVersion } from './repo.ts';

/** Whether the page would present this pass; a missing stored version is never presentable. */
export async function isPresentable(ctx: ServiceContext, pass: Pass): Promise<boolean> {
  const raw = await passJsonAtVersion(ctx.env.DB, pass.id, pass.version);
  return raw !== null && canPresent(pass, readStoredPassJson(raw), ctx.clock.now());
}

/** The pass file follows the page: a pass the page would not present is not served either. */
export async function assertPresentable(ctx: ServiceContext, pass: Pass): Promise<void> {
  if (!(await isPresentable(ctx, pass))) {
    throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  }
}
