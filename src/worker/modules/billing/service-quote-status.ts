import { quoteTerms } from '../../../shared/billing/quote/terms.ts';
import type { Catalog } from '../../../shared/catalog/types.ts';
import type { OverlayTerms } from '../../../shared/contracts/billing-overlay.ts';
import {
  type QuoteFigures,
  QuoteFiguresSchema,
  type QuoteInput,
  QuoteInputSchema,
} from '../../../shared/contracts/quotes.ts';
import type { QuoteDto } from '../../../shared/contracts/quotes-saved.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { byUserOfCaller } from '../idp/actor.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';
import { effectiveStatus, moveQuote, type QuoteRow } from './repo-quotes.ts';
import { canon } from './service-overlay-prepare.ts';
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

const enterpriseMeters = (catalog: Catalog) => {
  const meters = catalog.plans.find((p) => p.id === 'enterprise')?.meters;
  if (!meters)
    throw new ConflictError('The catalog has no Enterprise plan.', 'CATALOG_PLAN_MISSING');
  return meters;
};

/**
 * The terms a customer is held to, saved against today's: the overlay terms the quote stands for on the saved
 * catalog, and the paths that differ from what today's catalog and settings work out (a changed price, rate,
 * allowance or other Enterprise meter). Send and accept both use it. A saved catalog that is gone is stale.
 */
export async function savedTermsDrift(
  ctx: ServiceContext,
  row: QuoteRow,
  input: QuoteInput,
  fresh: QuoteFigures,
  catalog: Catalog,
): Promise<{ terms: OverlayTerms; moved: string[] }> {
  const version = await getVersionRow(ctx.env.DB, row.catalog_version);
  if (!version)
    throw new ConflictError("The quote's catalog is gone. Save a new quote.", 'QUOTE_STALE');
  const savedMeters = enterpriseMeters((await loadCatalog(ctx.env.DB, version)).catalog);
  const freshMeters = enterpriseMeters(catalog);
  const saved = QuoteFiguresSchema.parse(JSON.parse(row.figures_json));
  const terms = quoteTerms(input, saved, savedMeters);
  if (canon(terms) === canon(quoteTerms(input, fresh, freshMeters))) return { terms, moved: [] };
  const differs = (a: unknown, b: unknown) => canon(a) !== canon(b);
  const meters = Object.keys(saved.rates) as (keyof QuoteFigures['rates'])[];
  const moved = [
    ...(saved.quotedMinor !== fresh.quotedMinor ? ['quotedMinor'] : []),
    ...(['rates', 'allowances'] as const).flatMap((k) =>
      meters.filter((m) => differs(saved[k][m], fresh[k][m])).map((m) => `${k}.${m}`),
    ),
    ...(Object.keys(freshMeters) as (keyof typeof freshMeters)[])
      .filter((m) => !meters.includes(m as never) && differs(savedMeters[m], freshMeters[m]))
      .map((m) => `meters.${m}`),
  ];
  return { terms, moved: moved.length ? moved : ['terms'] };
}

export const staleError = (moved: string[]) =>
  new ConflictError('The pricing changed since this quote was saved.', 'QUOTE_STALE', {
    issues: moved.map((path) => ({ path, message: 'Changed since the quote was saved.' })),
  });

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
  const input = {
    ...QuoteInputSchema.parse(JSON.parse(row.input_json)),
    quotedMinor: row.quoted_minor,
  };
  const { figures, catalog } = await figuresFor(ctx, input);
  checkGuardrails(figures, row.note);
  const { moved } = await savedTermsDrift(ctx, row, input, figures, catalog);
  if (moved.length) throw staleError(moved);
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
