import { callerPrincipal, type PlatformCaller } from '../../platform/actor.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { inList } from '../../platform/authority-expr.ts';
import { BILLING_OVERLAY_ACCEPT_PURPOSE } from '../../platform/authority-restricted/billing-accounts.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';

export interface QuoteAcceptWrite {
  id: string;
  revision: number;
  orgId: string;
  overlayId: string;
  now: number;
  by: string;
  /** A note the body adds to a quote that was saved without one. */
  fillNote: string | null;
}

/** The quote becomes accepted at the revision read, and its audit row lands with it. */
export function quoteAcceptStatements(
  g: Grant,
  ctx: Pick<ServiceContext, 'clock' | 'requestId'>,
  w: QuoteAcceptWrite,
  audit: AuditEntry,
): void {
  g.update('billing_quotes', {
    set: {
      status: 'accepted',
      org_id: w.orgId,
      accepted_at: w.now,
      accepted_by: w.by,
      accepted_overlay_id: w.overlayId,
      updated_at: w.now,
      updated_by: w.by,
      ...(w.fillNote ? { note: w.fillNote } : {}),
    },
    inc: ['revision'],
    where: { id: w.id, status: inList(['draft', 'sent']), revision: w.revision },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
}

/** The same terms are already in force: only the quote moves, and it points at the overlay that is. */
export async function linkQuoteToOverlay(
  ctx: ServiceContext,
  admin: PlatformCaller,
  w: QuoteAcceptWrite,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_OVERLAY_ACCEPT_PURPOSE,
    principal: callerPrincipal(admin),
    target: w.id,
    tables: ['billing_quotes'],
    codes: { lineage: 'QUOTE_CHANGED' },
  });
  quoteAcceptStatements(g, ctx, w, audit);
  await g.commit();
}
