import {
  type QuoteFigures,
  QuoteFiguresSchema,
  type QuoteInput,
} from '../../../shared/contracts/quotes.ts';
import type { QuoteDto } from '../../../shared/contracts/quotes-saved.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { byUserOfCaller } from '../idp/actor.ts';
import { effectiveStatus, moveQuote, type QuoteRow } from './repo-quotes.ts';
import { checkCustomer, checkGuardrails } from './service-quote-save.ts';
import { loadQuote, readQuote } from './service-quote-view.ts';
import { figuresFor } from './service-quotes.ts';

/** A platform audit row with no org; the customer is named in the detail. */
const entry = (actor: Actor, row: QuoteRow, action: string, detail: Record<string, unknown>) => ({
  ...auditActor(actor),
  orgId: null,
  action,
  targetType: 'billing_quote',
  targetId: row.id,
  detail: row.org_id ? { org: row.org_id, ...detail } : detail,
});

/**
 * The saved terms a customer is held to: the price and each metered meter's rate and allowance. The paths
 * that differ between what was saved and what today's catalog works out. Send and accept both use it.
 */
export function staleTerms(saved: QuoteFigures, fresh: QuoteFigures): string[] {
  const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  const meters = Object.keys(saved.rates) as (keyof QuoteFigures['rates'])[];
  return [
    ...(saved.quotedMinor !== fresh.quotedMinor ? ['quotedMinor'] : []),
    ...(['rates', 'allowances'] as const).flatMap((k) =>
      meters.filter((m) => differs(saved[k][m], fresh[k][m])).map((m) => `${k}.${m}`),
    ),
  ];
}

const log = (ctx: ServiceContext, event: string, row: QuoteRow) =>
  ctx.log.info(event, { quoteId: row.id, ...(row.org_id ? { orgId: row.org_id } : {}) });

/**
 * A draft is sent: the figures are worked out again on today's catalog and settings, and the terms the customer
 * sees must be the ones saved. A change in a rate or allowance asks for a new save; a change in the price a
 * margin or floor rule reads is refused.
 */
export async function sendQuote(
  ctx: ServiceContext,
  actor: Actor,
  admin: PlatformCaller,
  id: string,
  revision: number,
): Promise<QuoteDto> {
  const row = await loadQuote(ctx, id);
  const now = ctx.clock.now();
  if (effectiveStatus(row, now) === 'expired')
    throw new ConflictError('This quote has expired. Save a new quote.', 'QUOTE_EXPIRED');
  if (row.status !== 'draft')
    throw new ConflictError('Only a draft can be sent. Save a new quote.', 'QUOTE_NOT_DRAFT');
  if (row.revision !== revision)
    throw new ConflictError('The quote changed. Reload and retry.', 'QUOTE_CHANGED');
  await checkCustomer(ctx, row.org_id);
  const input = JSON.parse(row.input_json) as QuoteInput;
  const { figures } = await figuresFor(ctx, { ...input, quotedMinor: row.quoted_minor });
  checkGuardrails(figures, row.note);
  const saved = QuoteFiguresSchema.parse(JSON.parse(row.figures_json));
  const moved = staleTerms(saved, figures);
  if (moved.length)
    throw new ConflictError('The pricing changed since this quote was saved.', 'QUOTE_STALE', {
      issues: moved.map((path) => ({ path, message: 'Changed since the quote was saved.' })),
    });
  await moveQuote(
    ctx,
    { id, revision, to: 'sent', admin, by: await byUserOfCaller(ctx.env.DB, admin), now },
    entry(actor, row, 'billing.quote_send', {
      quotedMinor: row.quoted_minor,
      expiresOn: row.expires_on,
    }),
  );
  log(ctx, 'billing.quote_sent', row);
  return readQuote(ctx, id);
}

/** End a draft or sent quote now. A lapsed one closes the same way. */
export async function expireQuote(
  ctx: ServiceContext,
  actor: Actor,
  admin: PlatformCaller,
  id: string,
  revision: number,
): Promise<QuoteDto> {
  const row = await loadQuote(ctx, id);
  if (row.status === 'accepted' || row.status === 'expired')
    throw new ConflictError('This quote is closed.', 'QUOTE_NOT_OPEN');
  if (row.revision !== revision)
    throw new ConflictError('The quote changed. Reload and retry.', 'QUOTE_CHANGED');
  await moveQuote(
    ctx,
    {
      id,
      revision,
      to: 'expired',
      admin,
      by: await byUserOfCaller(ctx.env.DB, admin),
      now: ctx.clock.now(),
    },
    entry(actor, row, 'billing.quote_expire', {}),
  );
  log(ctx, 'billing.quote_expired', row);
  return readQuote(ctx, id);
}
