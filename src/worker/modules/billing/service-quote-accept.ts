import { quoteTerms } from '../../../shared/billing/quote/terms.ts';
import type { Catalog } from '../../../shared/catalog/types.ts';
import type { OverlayDto } from '../../../shared/contracts/billing-overlay.ts';
import { QuoteFiguresSchema, QuoteInputSchema } from '../../../shared/contracts/quotes.ts';
import type { AcceptQuoteInput, QuoteDto } from '../../../shared/contracts/quotes-saved.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { byUserOfCaller } from '../idp/actor.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';
import { overlayById } from './repo-overlay.ts';
import { linkQuoteToOverlay, quoteAcceptStatements } from './repo-quote-accept.ts';
import { effectiveStatus, type QuoteRow, quoteById } from './repo-quotes.ts';
import { commitOverlay, readOverlay } from './service-overlay.ts';
import { canon, dtoOf, prepareOverlay } from './service-overlay-prepare.ts';
import { checkCustomer, checkGuardrails } from './service-quote-save.ts';
import { staleTerms } from './service-quote-status.ts';
import { loadQuote, readQuote } from './service-quote-view.ts';
import { figuresFor } from './service-quotes.ts';

const enterpriseMeters = (catalog: Catalog) => {
  const meters = catalog.plans.find((p) => p.id === 'enterprise')?.meters;
  if (!meters) throw new ConflictError('The catalog has no Enterprise plan.', 'CATALOG_NOT_FOUND');
  return meters;
};

const notOpen = () =>
  new ConflictError('This quote is closed. Save a new quote.', 'QUOTE_NOT_OPEN');

/** The quote's own org is the one named; an accepted quote answers the same org again and refuses another. */
function checkOpen(row: QuoteRow, orgId: string, now: number): 'accepted' | 'open' {
  if (row.status === 'accepted') {
    if (row.org_id !== orgId) throw notOpen();
    return 'accepted';
  }
  if (row.status === 'expired') throw notOpen();
  if (effectiveStatus(row, now) === 'expired')
    throw new ConflictError('This quote has expired. Save a new quote.', 'QUOTE_EXPIRED');
  if (row.org_id !== null && row.org_id !== orgId)
    throw new ValidationError(
      'This quote is for another organization.',
      [{ path: 'orgId', message: "Not this quote's organization." }],
      'QUOTE_ORG_MISMATCH',
    );
  return 'open';
}

/** After an aborted batch: say whether the quote closed or changed, else the plan did. */
async function explainAbort(ctx: ServiceContext, row: QuoteRow, error: unknown): Promise<never> {
  if (error instanceof ConflictError && error.code === 'BILLING_CHANGED') {
    const now = await quoteById(ctx.env.DB, row.id);
    if (now && now.status !== 'draft' && now.status !== 'sent') throw notOpen();
    if (now && now.revision !== row.revision)
      throw new ConflictError('The quote changed. Reload and retry.', 'QUOTE_CHANGED');
  }
  throw error;
}

/**
 * A platform admin accepts a saved quote for an org. The terms are the ones saved: if today's catalog or
 * settings would work out different terms the accept is refused (`QUOTE_STALE`); margin and floor are checked
 * on today's figures. The overlay, its subscription and the accepted quote commit together.
 */
export async function acceptQuote(
  ctx: ServiceContext,
  actor: Actor,
  admin: PlatformCaller,
  id: string,
  body: AcceptQuoteInput,
): Promise<{ quote: QuoteDto; overlay: OverlayDto }> {
  const row = await loadQuote(ctx, id);
  const now = ctx.clock.now();
  if (checkOpen(row, body.orgId, now) === 'accepted') {
    const stored = row.accepted_overlay_id
      ? await overlayById(ctx.env.DB, row.accepted_overlay_id)
      : null;
    return {
      quote: await readQuote(ctx, id),
      overlay: stored ? dtoOf(stored) : await readOverlay(ctx, body.orgId),
    };
  }
  await checkCustomer(ctx, body.orgId);

  const saved = QuoteInputSchema.parse(JSON.parse(row.input_json));
  const input = { ...saved, quotedMinor: row.quoted_minor };
  const { figures: fresh, catalog } = await figuresFor(ctx, input);
  const note = row.note ?? body.note ?? null;
  checkGuardrails(fresh, note);

  const savedVersion = await getVersionRow(ctx.env.DB, row.catalog_version);
  const savedCatalog = savedVersion
    ? (await loadCatalog(ctx.env.DB, savedVersion)).catalog
    : catalog;
  const terms = quoteTerms(
    input,
    QuoteFiguresSchema.parse(JSON.parse(row.figures_json)),
    enterpriseMeters(savedCatalog),
  );
  if (canon(terms) !== canon(quoteTerms(input, fresh, enterpriseMeters(catalog)))) {
    const moved = staleTerms(QuoteFiguresSchema.parse(JSON.parse(row.figures_json)), fresh);
    throw new ConflictError('The pricing changed since this quote was saved.', 'QUOTE_STALE', {
      issues: (moved.length ? moved : ['terms']).map((path) => ({
        path,
        message: 'Changed since the quote was saved.',
      })),
    });
  }

  const prepared = await prepareOverlay(
    ctx,
    actor,
    admin,
    body.orgId,
    { terms, ...(note ? { note } : {}) },
    { quote: id },
  );
  const by = await byUserOfCaller(ctx.env.DB, admin);
  const accept = {
    id,
    revision: row.revision,
    orgId: body.orgId,
    now,
    by,
    fillNote: row.note === null ? (body.note ?? null) : null,
  };
  const audit = (overlayId: string, catalogVersion: number) => ({
    ...auditActor(actor),
    orgId: body.orgId,
    action: 'billing.quote_accept',
    targetType: 'billing_quote',
    targetId: id,
    detail: { overlay: overlayId, quotedMinor: row.quoted_minor, catalogVersion },
  });
  try {
    if ('unchanged' in prepared)
      await linkQuoteToOverlay(
        ctx,
        admin,
        { ...accept, overlayId: prepared.unchanged.id },
        audit(prepared.unchanged.id, prepared.unchanged.catalogVersion),
      );
    else {
      const w = prepared.write;
      await commitOverlay(ctx, w, (g) =>
        quoteAcceptStatements(
          g,
          ctx,
          { ...accept, now: w.now, by: w.by, overlayId: w.overlayId },
          audit(w.overlayId, w.catalogVersion),
        ),
      );
    }
  } catch (error) {
    return explainAbort(ctx, row, error);
  }
  ctx.log.info('billing.quote_accepted', { quoteId: id, orgId: body.orgId });
  return {
    quote: await readQuote(ctx, id),
    overlay: 'unchanged' in prepared ? prepared.unchanged : await readOverlay(ctx, body.orgId),
  };
}
