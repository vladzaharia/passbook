import type {
  BillingCreditCreateInput,
  BillingCreditDto,
  BillingCreditListDto,
} from '../../../shared/contracts/billing-credits.ts';
import type { Actor } from '../../platform/actor.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { creditAccount, insertCredit, listCredits } from './repo-credits.ts';

const HOUR_MS = 3_600_000;
const MIN_EXPIRY_MS = 24 * HOUR_MS;
const MAX_EXPIRY_MS = 5 * 365 * 24 * HOUR_MS;

async function openAccount(ctx: ServiceContext, orgId: string) {
  const account = await creditAccount(ctx.env.DB, orgId);
  if (!account || account.purged_at !== null)
    throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  return account;
}

/** Records a USD credit on an org. The note stays in the row: the audit row and the log carry no free text. */
export async function createCredit(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  input: BillingCreditCreateInput,
  idempotencyKey: string,
): Promise<BillingCreditDto> {
  const now = ctx.clock.now();
  const { expiresAt } = input;
  if (expiresAt !== null && (expiresAt < now + MIN_EXPIRY_MS || expiresAt > now + MAX_EXPIRY_MS))
    throw new ValidationError(
      'Choose an expiry between 24 hours and 5 years from now, or none.',
      [{ path: 'expiresAt', message: 'Out of range.' }],
      'CREDIT_EXPIRY_RANGE',
    );
  const account = await openAccount(ctx, orgId);
  if (account.closed_at !== null)
    throw new ConflictError('The organization is closed.', 'BILLING_ACCOUNT_CLOSED');
  if (account.currency !== input.currency)
    throw new ConflictError('The credit currency must match the account.', 'CREDIT_CURRENCY');

  const id = ctx.ids.id();
  try {
    await insertCredit(
      ctx,
      admin,
      {
        id,
        orgId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        reason: input.reason,
        note: input.note,
        expiresAt,
        idempotencyKey,
        now,
      },
      {
        actorType: admin.actorType,
        actorId: admin.actorId,
        orgId,
        action: 'billing.credit_create',
        targetType: 'billing_credit',
        targetId: id,
        detail: {
          amountMinor: input.amountMinor,
          currency: input.currency,
          reason: input.reason,
          expiresAt,
          idempotent: false,
        },
      },
    );
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique')
      throw new ConflictError('The first request is still running.', 'IDEMPOTENCY_IN_PROGRESS');
    throw error;
  }
  ctx.log.info('billing.credit_create', { orgId, code: input.reason });
  const created = (await listCredits(ctx.env.DB, orgId, 500, null)).find((c) => c.id === id);
  if (!created) throw new NotFoundError('Credit not found.', 'ORG_NOT_FOUND');
  return created;
}

export async function listOrgCredits(
  ctx: ServiceContext,
  orgId: string,
  q: { cursor?: string | undefined; limit: number },
): Promise<BillingCreditListDto> {
  await openAccount(ctx, orgId);
  const m = q.cursor ? /^(\d+)_(.+)$/.exec(q.cursor) : null;
  const rows = await listCredits(
    ctx.env.DB,
    orgId,
    q.limit,
    m ? { createdAt: Number(m[1]), id: m[2] as string } : null,
  );
  const items = rows.slice(0, q.limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > q.limit && last ? `${last.createdAt}_${last.id}` : null,
  };
}
