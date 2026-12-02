import { QuoteFiguresSchema, QuoteInputSchema } from '../../../shared/contracts/quotes.ts';
import type {
  QuoteDto,
  QuoteStatus,
  QuoteSummaryDto,
} from '../../../shared/contracts/quotes-saved.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { effectiveStatus, listQuotes, type QuoteRow, quoteById } from './repo-quotes.ts';

const customerOf = (r: QuoteRow) => ({
  orgId: r.org_id,
  orgName: r.org_name,
  prospect: r.prospect,
});

/** The quote as the API shows it; `status` is the effective one. */
export const quoteDto = (r: QuoteRow, now: number): QuoteDto => ({
  id: r.id,
  revision: r.revision,
  status: effectiveStatus(r, now),
  customer: customerOf(r),
  input: QuoteInputSchema.parse(JSON.parse(r.input_json)),
  figures: QuoteFiguresSchema.parse(JSON.parse(r.figures_json)),
  quotedMinor: r.quoted_minor,
  suggestedMinor: r.suggested_minor,
  note: r.note,
  catalogVersion: r.catalog_version,
  zone: r.zone,
  expiresOn: r.expires_on,
  expiresAt: r.expires_at,
  created: { at: r.created_at, by: r.created_by },
  updated: { at: r.updated_at, by: r.updated_by },
  sent: r.sent_at !== null && r.sent_by !== null ? { at: r.sent_at, by: r.sent_by } : null,
  accepted:
    r.accepted_at !== null && r.accepted_by !== null && r.accepted_overlay_id !== null
      ? { at: r.accepted_at, by: r.accepted_by, overlayId: r.accepted_overlay_id }
      : null,
  expired:
    r.expired_at !== null && r.expired_by !== null ? { at: r.expired_at, by: r.expired_by } : null,
});

export const loadQuote = async (ctx: ServiceContext, id: string): Promise<QuoteRow> => {
  const row = await quoteById(ctx.env.DB, id);
  if (!row) throw new NotFoundError('Quote not found.', 'QUOTE_NOT_FOUND');
  return row;
};

export async function readQuote(ctx: ServiceContext, id: string): Promise<QuoteDto> {
  return quoteDto(await loadQuote(ctx, id), ctx.clock.now());
}

const CURSOR = /^(\d{1,16})_([0-9a-f-]{36})$/;

/** A cursor that does not parse is refused. */
export async function listSavedQuotes(
  ctx: ServiceContext,
  q: {
    status?: string | undefined;
    orgId?: string | undefined;
    cursor?: string | undefined;
    limit: number;
  },
): Promise<{ items: QuoteSummaryDto[]; nextCursor: string | null }> {
  const now = ctx.clock.now();
  const m = q.cursor ? CURSOR.exec(q.cursor) : null;
  if (q.cursor && !m) throw new ValidationError('Invalid cursor.', [], 'INVALID_CURSOR');
  const rows = await listQuotes(ctx.env.DB, {
    statuses: q.status ? (q.status.split(',') as QuoteStatus[]) : undefined,
    orgId: q.orgId,
    now,
    after: m ? { at: Number(m[1]), id: m[2] as string } : undefined,
    limit: q.limit,
  });
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      id: r.id,
      status: effectiveStatus(r, now),
      customer: customerOf(r),
      suggestedMinor: r.suggested_minor,
      quotedMinor: r.quoted_minor,
      marginPct: r.margin_pct,
      expiresOn: r.expires_on,
      updatedAt: r.updated_at,
    })),
    nextCursor: rows.length > q.limit && last ? `${last.created_at}_${last.id}` : null,
  };
}
