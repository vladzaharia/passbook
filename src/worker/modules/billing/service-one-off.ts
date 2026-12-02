import { ratingInputHash } from '../../../shared/billing/canonical.ts';
import { sumMinor } from '../../../shared/billing/rate/money.ts';
import { rateMonth } from '../../../shared/billing/rate/rate-month.ts';
import {
  RATER_VERSION,
  type StatementResult,
} from '../../../shared/billing/rate/rate-statement.ts';
import type { RateInput, RateLine, RateResult } from '../../../shared/billing/rate/types.ts';
import type { StatementKind } from '../../../shared/contracts/billing-statements.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { NewStatement } from './repo-statement-write.ts';
import type { Buy, PurchaseContext } from './service-addons.ts';

/** A statement for one purchase or one event pass, billed when it is bought (S1 D7). */
export interface OneOffInput {
  orgId: string;
  source: { kind: 'purchase' | 'event_pass'; id: string };
  /** The fees the purchase adds: advance fees, at their full amount. */
  lines: readonly RateLine[];
  /** What the customer accepted. The lines must add up to it. */
  acceptedTotalMinor: number;
  /** The month as rated at purchase; it carries the evidence and the hash. */
  input: RateInput;
  /** The purchase's span: from now to the end of its period, or the event's own. */
  span: readonly [number, number];
  zone: string;
  catalogVersion: number;
}

export interface PreparedOneOff {
  statement: NewStatement;
  /** Hands out the ids of the lines, in the order the statement writes them. */
  newId: () => string;
  /** The line a purchase of `addonId` is billed on, for `billing_purchases.statement_line_id`. */
  lineIdFor: (match: (l: RateLine) => boolean) => string | null;
}

/**
 * Builds a one-off statement to be written in the caller's own batch (the purchase or event pass), so it carries
 * that batch's idempotency. A total that is not the accepted one throws `ONE_OFF_MISMATCH` and writes nothing.
 */
export async function prepareOneOff(ctx: ServiceContext, o: OneOffInput): Promise<PreparedOneOff> {
  const total = sumMinor([...o.lines]);
  if (total !== o.acceptedTotalMinor)
    throw new ConflictError('The price changed. Review the new total.', 'ONE_OFF_MISMATCH');
  const now = ctx.clock.now();
  const result: StatementResult = {
    lines: [...o.lines],
    subtotalMinor: total,
    creditsMinor: 0,
    total,
    evidence: rateMonth(o.input).evidence,
  };
  const ids = o.lines.map(() => ctx.ids.id());
  let next = 0;
  const statement: NewStatement = {
    id: ctx.ids.id(),
    kind: 'one_off' satisfies StatementKind,
    periodKey: `${o.source.kind}:${o.source.id}`,
    reissue: 0,
    replacesId: null,
    periodStartMs: o.span[0],
    periodEndMs: o.span[1],
    timeZone: o.zone,
    zoneFallback: false,
    catalogVersion: o.catalogVersion,
    result,
    ratingInputHash: await ratingInputHash({
      closing: o.input,
      opening: o.input,
      closingOverlayRevision: o.input.overlay ? 0 : null,
      openingOverlayRevision: o.input.overlay ? 0 : null,
    }),
    raterVersion: RATER_VERSION,
    covers: { arrears: o.span, advance: o.span },
    now,
  };
  return {
    statement,
    newId: () => ids[next++] ?? ctx.ids.id(),
    lineIdFor: (match) => {
      const i = o.lines.findIndex(match);
      return i < 0 ? null : (ids[i] ?? null);
    },
  };
}

/** The advance fees of an add-on purchase, from the preview's lines for the add-ons bought. Null when none is billed. */
export async function purchaseOneOff(
  ctx: ServiceContext,
  p: PurchaseContext,
  buys: readonly Buy[],
  purchaseId: string,
  previewLines: readonly RateLine[],
): Promise<PreparedOneOff | null> {
  const ids = new Set(buys.map((b) => b.addonId));
  const lines = previewLines.filter((l) => l.addonId !== undefined && ids.has(l.addonId));
  if (!lines.length) return null;
  return prepareOneOff(ctx, {
    orgId: p.orgId,
    source: { kind: 'purchase', id: purchaseId },
    lines,
    acceptedTotalMinor: sumMinor(lines),
    input: p.input,
    span: [p.now, p.periodEnd],
    zone: p.zone,
    catalogVersion: p.sub.catalog_version,
  });
}

/**
 * C7's final statement: the arrears of the period it closes, as the rater bills them (D4). The advance fees of
 * the period were billed at its start, so the statement carries none. It is written beside the period close.
 */
export async function finalStatement(
  ctx: ServiceContext,
  c: {
    orgId: string;
    zone: string;
    now: number;
    period: { startMs: number; month: string };
    input: RateInput;
  },
  final: RateResult,
  catalogVersion: number,
  platform: boolean,
  prior: { id: string; reissue: number } | null,
): Promise<NewStatement> {
  const credits = sumMinor(final.lines.filter((l) => l.kind === 'credit'));
  const span = [c.period.startMs, Math.max(c.now, c.period.startMs)] as const;
  return {
    id: ctx.ids.id(),
    kind: 'final' satisfies StatementKind,
    periodKey: c.period.month,
    reissue: prior ? prior.reissue + 1 : 0,
    replacesId: prior?.id ?? null,
    periodStartMs: span[0],
    periodEndMs: span[1],
    timeZone: c.zone,
    zoneFallback: false,
    catalogVersion,
    result: {
      lines: final.lines,
      subtotalMinor: final.total - credits,
      creditsMinor: credits,
      total: final.total,
      evidence: final.evidence,
    },
    ratingInputHash: await ratingInputHash({
      closing: c.input,
      opening: c.input,
      closingOverlayRevision: c.input.overlay ? 0 : null,
      openingOverlayRevision: c.input.overlay ? 0 : null,
    }),
    raterVersion: RATER_VERSION,
    covers: { arrears: span, advance: [span[1], span[1]] },
    now: c.now,
    ...(platform ? { orgId: c.orgId } : {}),
  };
}
