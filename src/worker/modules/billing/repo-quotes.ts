import { callerPrincipal, type PlatformCaller } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { inList } from '../../platform/authority-expr.ts';
import {
  BILLING_QUOTE_SAVE_PURPOSE,
  BILLING_QUOTE_STATUS_PURPOSE,
} from '../../platform/authority-restricted/billing-quotes.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'expired';

export interface QuoteRow {
  id: string;
  org_id: string | null;
  org_name: string | null;
  prospect: string | null;
  status: QuoteStatus;
  revision: number;
  input_json: string;
  figures_json: string;
  quoted_minor: number;
  suggested_minor: number;
  margin_pct: number;
  catalog_version: number;
  note: string | null;
  zone: string;
  expires_on: string;
  expires_at: number;
  created_at: number;
  created_by: string;
  updated_at: number;
  updated_by: string;
  sent_at: number | null;
  sent_by: string | null;
  accepted_at: number | null;
  accepted_by: string | null;
  accepted_overlay_id: string | null;
  expired_at: number | null;
  expired_by: string | null;
}

const FROM = 'FROM billing_quotes q LEFT JOIN orgs o ON o.id = q.org_id';
const COLUMNS = `q.id, q.org_id, o.name AS org_name, q.prospect, q.status, q.revision, q.input_json, q.figures_json,
  q.quoted_minor, q.suggested_minor, json_extract(q.figures_json, '$.marginPct.quoted') AS margin_pct,
  q.catalog_version, q.note, q.zone, q.expires_on, q.expires_at, q.created_at, q.created_by, q.updated_at,
  q.updated_by, q.sent_at, q.sent_by, q.accepted_at, q.accepted_by, q.accepted_overlay_id, q.expired_at, q.expired_by`;

/** A draft or sent quote past its valid-until day reads as expired; nothing writes that (no cron). */
export const effectiveStatus = (row: Pick<QuoteRow, 'status' | 'expires_at'>, now: number) =>
  (row.status === 'draft' || row.status === 'sent') && row.expires_at <= now
    ? 'expired'
    : row.status;

export const orgExists = async (db: D1Database, id: string) =>
  (await first<{ x: number }>(db, 'SELECT 1 AS x FROM orgs WHERE id = ?', [id])) !== null;

export const quoteById = (db: D1Database, id: string) =>
  first<QuoteRow>(db, `SELECT ${COLUMNS} ${FROM} WHERE q.id = ?`, [id]);

/** Newest first. One row past `limit` says there is more. */
export function listQuotes(
  db: D1Database,
  q: {
    statuses: QuoteStatus[] | undefined;
    orgId: string | undefined;
    now: number;
    after: { at: number; id: string } | undefined;
    limit: number;
  },
) {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.statuses) {
    const parts = q.statuses.map((s) => {
      if (s === 'accepted') return "q.status = 'accepted'";
      if (s === 'expired') {
        params.push(q.now);
        return "(q.status = 'expired' OR (q.status IN ('draft', 'sent') AND q.expires_at <= ?))";
      }
      params.push(s, q.now);
      return '(q.status = ? AND q.expires_at > ?)';
    });
    where.push(`(${parts.join(' OR ')})`);
  }
  if (q.orgId) {
    where.push('q.org_id = ?');
    params.push(q.orgId);
  }
  if (q.after) {
    where.push('(q.created_at < ? OR (q.created_at = ? AND q.id < ?))');
    params.push(q.after.at, q.after.at, q.after.id);
  }
  params.push(q.limit + 1);
  return all<QuoteRow>(
    db,
    `SELECT ${COLUMNS} ${FROM}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
     ORDER BY q.created_at DESC, q.id DESC LIMIT ?`,
    params,
  );
}

/** What a save or a draft change stores; the service has computed every figure. */
export interface QuoteFields {
  orgId: string | null;
  prospect: string | null;
  inputJson: string;
  figuresJson: string;
  quotedMinor: number;
  suggestedMinor: number;
  catalogVersion: number;
  note: string | null;
  zone: string;
  expiresOn: string;
  expiresAt: number;
}

interface Who {
  admin: PlatformCaller;
  by: string;
  now: number;
}

const quoteGrant = (ctx: ServiceContext, purpose: string, admin: PlatformCaller, id: string) =>
  grant(ctx, {
    purpose,
    principal: callerPrincipal(admin),
    target: id,
    tables: ['billing_quotes'],
    codes: { lineage: 'QUOTE_CHANGED' },
  });

/** `platform.billing.quote_save`: a new draft and its audit row. */
export async function insertQuote(
  ctx: ServiceContext,
  w: Who & { id: string; fields: QuoteFields },
  audit: AuditEntry,
): Promise<void> {
  const g = quoteGrant(ctx, BILLING_QUOTE_SAVE_PURPOSE, w.admin, w.id);
  const f = w.fields;
  g.insertSelect(
    'billing_quotes',
    [
      'id',
      'org_id',
      'prospect',
      'status',
      'revision',
      'input_json',
      'figures_json',
      'quoted_minor',
      'suggested_minor',
      'catalog_version',
      'note',
      'zone',
      'expires_on',
      'expires_at',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
    ],
    [
      w.id,
      f.orgId,
      f.prospect,
      'draft',
      1,
      f.inputJson,
      f.figuresJson,
      f.quotedMinor,
      f.suggestedMinor,
      f.catalogVersion,
      f.note,
      f.zone,
      f.expiresOn,
      f.expiresAt,
      w.now,
      w.by,
      w.now,
      w.by,
    ],
  );
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** `platform.billing.quote_save`: a draft at the revision the caller read. */
export async function updateDraft(
  ctx: ServiceContext,
  w: Who & { id: string; revision: number; fields: QuoteFields },
  audit: AuditEntry,
): Promise<void> {
  const g = quoteGrant(ctx, BILLING_QUOTE_SAVE_PURPOSE, w.admin, w.id);
  const f = w.fields;
  g.update('billing_quotes', {
    set: {
      org_id: f.orgId,
      prospect: f.prospect,
      input_json: f.inputJson,
      figures_json: f.figuresJson,
      quoted_minor: f.quotedMinor,
      suggested_minor: f.suggestedMinor,
      catalog_version: f.catalogVersion,
      note: f.note,
      zone: f.zone,
      expires_on: f.expiresOn,
      expires_at: f.expiresAt,
      updated_at: w.now,
      updated_by: w.by,
    },
    inc: ['revision'],
    where: { id: w.id, status: 'draft', revision: w.revision },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** `platform.billing.quote_status`: a draft or sent quote at the revision read becomes sent or expired. */
export async function moveQuote(
  ctx: ServiceContext,
  w: Who & { id: string; revision: number; to: 'sent' | 'expired' },
  audit: AuditEntry,
): Promise<void> {
  const g = quoteGrant(ctx, BILLING_QUOTE_STATUS_PURPOSE, w.admin, w.id);
  g.update('billing_quotes', {
    set: {
      status: w.to,
      ...(w.to === 'sent'
        ? { sent_at: w.now, sent_by: w.by }
        : { expired_at: w.now, expired_by: w.by }),
      updated_at: w.now,
      updated_by: w.by,
    },
    inc: ['revision'],
    where: {
      id: w.id,
      status: inList(w.to === 'sent' ? ['draft'] : ['draft', 'sent']),
      revision: w.revision,
    },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
  await g.commit();
}
