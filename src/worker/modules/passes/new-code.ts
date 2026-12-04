import { bump } from '../../platform/counters.ts';
import { ConflictError, RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { rotateIfClaimed, rotateIfDelivered } from '../prints/claim-rotate.ts';
import { dropPrintPdfs } from '../prints/pdf-drop.ts';
import { activePrint } from '../prints/repo.ts';
import type { TenantPassWrite } from './http.ts';
import { getPassForWrite } from './pass-access.ts';
import { publishPass } from './publish.ts';
import type { ScopeArg } from './scope.ts';
import type { Actor } from './service.ts';

/** Subtracts a reserved count; a failing refund is logged so it never hides the error being handled. */
export async function refundCounter(
  ctx: ServiceContext,
  key: string,
  window: number,
): Promise<void> {
  try {
    await bump(ctx.env.DB, key, window, -1);
  } catch (error) {
    ctx.log.error('counter.refund_failed', { code: 'COUNTER_REFUND_FAILED', error });
  }
}

/**
 * Counts one New code against the pass's hourly limit before the work (a channel replace uses it too),
 * so parallel requests cannot all pass a check. Throws when over the limit; the returned function
 * gives the count back when nothing was changed.
 */
export async function reserveNewCode(
  ctx: ServiceContext,
  passId: string,
): Promise<() => Promise<void>> {
  const now = ctx.clock.now();
  const window = now - (now % HOUR);
  const key = `passes:newcode:${passId}`;
  if ((await bump(ctx.env.DB, key, window)) > NEW_CODES_PER_HOUR) {
    await refundCounter(ctx, key, window);
    throw new RateLimitedError(Math.ceil((window + HOUR - now) / 1000));
  }
  return () => refundCounter(ctx, key, window);
}

const causeOf = (actor: Actor) => (actor.type === 'api_key' ? 'api' : 'admin');
const HOUR = 3_600_000;
export const NEW_CODES_PER_HOUR = 3;

/**
 * Mints a new scan code for the pass in place and republishes it: same serial, token and holder, so
 * the holder's Wallet updates itself and a copy of the old barcode stops scanning. The audit row
 * never carries a code.
 */
export async function newPassCode(
  ctx: ServiceContext,
  actor: Actor,
  passId: string,
  scope: ScopeArg,
  authority?: TenantPassWrite,
): Promise<void> {
  const pass = await getPassForWrite(ctx.env.DB, passId, scope);
  if (pass.removedAt !== null || pass.status !== 'active')
    throw new ConflictError('Only an active pass can get a new code.', 'PASS_NOT_ACTIVE');
  const refund = await reserveNewCode(ctx, pass.id);
  const tx = { committed: false };
  try {
    await issueNewCode(ctx, actor, pass, scope, tx, authority);
  } catch (err) {
    // After the change committed the count stands: refunding would leave it uncounted.
    if (!tx.committed) await refund();
    throw err;
  }
  // The rotation ended the pass's prints; their PDFs go with them.
  await dropPrintPdfs(ctx, pass);
}

async function issueNewCode(
  ctx: ServiceContext,
  actor: Actor,
  pass: Awaited<ReturnType<typeof getPassForWrite>>,
  scope: ScopeArg,
  tx: { committed: boolean },
  authority?: TenantPassWrite,
): Promise<void> {
  const passId = pass.id;
  // A claimed print put a copy on a phone: a new code alone would update it, so the whole credential rotates.
  const rotation = authority ? { authority, actor } : undefined;
  if (await rotateIfClaimed(ctx, pass, rotation)) {
    tx.committed = true;
  } else {
    const printed = await activePrint(ctx.env.DB, pass.orgId, pass.id);
    await publishPass(ctx, {
      passId,
      orgScope: scope,
      cause: causeOf(actor),
      actor,
      force: true,
      rotateScanCode: true,
      ...(authority ? { authority } : {}),
      transferPendingError: () =>
        new ConflictError(
          'A holder transfer is pending. Try again after it finishes.',
          'PASS_CONFLICT',
        ),
    });
    tx.committed = true;
    await rotateIfDelivered(ctx, pass, printed?.id, rotation);
  }
}
