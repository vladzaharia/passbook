// What an organization may use (design-multi-tenancy.md section 2). Writes enforce it through the grant checks
// `entitled` and `withinLimit` (reasons `entitlement`, `limit`); this module reads it for DTOs and the read
// side. Fail closed: a missing or invalid value is a denial.
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  type EntitlementPreset,
  type EntitlementValue,
  entitledValue,
  parseEntitlementValue,
} from '../../shared/contracts/entitlements.ts';
import { ORG_BOUND_PRESETS } from '../../shared/contracts/orgs.ts';
import type { SqlValue } from './db.ts';
import { authorityDenied } from './errors.ts';
import type { Ids } from './ids.ts';
import { entitlementRows } from './repo-entitlements.ts';
import type { ServiceContext } from './service-context.ts';

export { entitled, withinLimit } from './authority-entitled.ts';

/** The catalog version a new org's first subscription points at: the seed (migration 0265). */
const FIRST_CATALOG_VERSION = 1;
/** Plans that are never billed: the account of an org on one of them is not billable. */
const UNBILLED_PRESETS: readonly string[] = ['legacy', ...ORG_BOUND_PRESETS];

/** Where the rows go: a grant, or the raw accept batch of a new org that has no principal yet. */
export interface OrgRowSink {
  insertSelect(table: string, columns: string[], values: SqlValue[]): unknown;
}

/**
 * The entitlements row of a new org, in the same batch as the org insert, with its billing account and first
 * subscription (C5). Every path that inserts an org calls this (a test enumerates them): an org without a row
 * fails closed everywhere. Baked and platform-owned orgs are `legacy`; a platform admin picks the preset of a
 * created org.
 */
export function addOrgEntitlements(
  g: OrgRowSink,
  ids: Ids,
  orgId: string,
  preset: EntitlementPreset,
  now: number,
): void {
  g.insertSelect('org_entitlements', ['org_id', 'preset', 'updated_at'], [orgId, preset, now]);
  g.insertSelect(
    'billing_accounts',
    ['org_id', 'payer_org_id', 'billable', 'created_at', 'updated_at'],
    [orgId, orgId, UNBILLED_PRESETS.includes(preset) ? 0 : 1, now, now],
  );
  g.insertSelect(
    'billing_subscriptions',
    [
      'id',
      'org_id',
      'catalog_version',
      'plan_id',
      'interval',
      'status',
      'starts_at',
      'change_kind',
    ],
    [ids.id(), orgId, FIRST_CATALOG_VERSION, preset, 'month', 'active', now, 'new'],
  );
}

/** The org's resolved values; a key absent here is not entitled. */
export type Entitlements = Partial<Record<EntitlementKey, EntitlementValue>>;

// One read per org per request (design-multi-tenancy.md section 2.3): a door read asks for the same org's
// plan several times. Only a request context (it has an id) is memoised; a job or a test context reads each time.
// The memo hangs off the request's own id generator, so a repeated or client-supplied request id never shares reads.
const memos = new WeakMap<object, Map<string, Promise<Entitlements>>>();

function memoOf(ctx: ServiceContext): Map<string, Promise<Entitlements>> {
  let memo = memos.get(ctx.ids);
  if (memo === undefined) {
    memo = new Map();
    memos.set(ctx.ids, memo);
  }
  return memo;
}

export function entitlementsOf(ctx: ServiceContext, orgId: string): Promise<Entitlements> {
  if (ctx.requestId === null) return readEntitlements(ctx, orgId);
  const memo = memoOf(ctx);
  const hit = memo.get(orgId);
  if (hit !== undefined) return hit;
  const read = readEntitlements(ctx, orgId);
  memo.set(orgId, read);
  // A failed read is not kept: the next ask tries again.
  read.catch(() => memo.delete(orgId));
  return read;
}

async function readEntitlements(ctx: ServiceContext, orgId: string): Promise<Entitlements> {
  return entitlementsOfRows(ctx, orgId, await entitlementRows(ctx.env.DB, orgId));
}

/** Hands a request the rows its caller already read in a batch, so the door's own read costs no trip. */
export function seedEntitlements(
  ctx: ServiceContext,
  orgId: string,
  rows: readonly { key: string; value: string }[],
): void {
  if (ctx.requestId === null) return;
  const memo = memoOf(ctx);
  if (!memo.has(orgId)) memo.set(orgId, Promise.resolve(entitlementsOfRows(ctx, orgId, rows)));
}

/** The values of rows already read (e.g. in a caller's batch). */
export function entitlementsOfRows(
  ctx: Pick<ServiceContext, 'log'>,
  orgId: string,
  rows: readonly { key: string; value: string }[],
): Entitlements {
  const out: Entitlements = {};
  for (const row of rows) {
    const key = ENTITLEMENT_KEYS.find((k) => k === row.key);
    // A stored key the registry lacks is ignored; one with an invalid value is logged and left out (denied).
    if (key === undefined) continue;
    const value = parseEntitlementValue(key, parseJson(row.value));
    if (value === undefined)
      ctx.log.error('entitlement.invalid_value', { code: 'ENTITLEMENT_INVALID', orgId, key });
    else out[key] = value;
  }
  return out;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // The column is CHECK json_valid; a failure here is not a value, so the caller treats it as invalid.
    return undefined;
  }
}

/** See `entitledValue`: `want` is the minimum level or the list item. */
export const isEntitled = (e: Entitlements, key: EntitlementKey, want?: string): boolean =>
  entitledValue(key, e[key], want);

/** Throws the `entitlement` refusal (403 `FEATURE_NOT_INCLUDED`) unless the org is entitled. */
export async function requireEntitled(
  ctx: ServiceContext,
  orgId: string,
  key: EntitlementKey,
  want?: string,
): Promise<void> {
  if (!isEntitled(await entitlementsOf(ctx, orgId), key, want))
    throw authorityDenied('entitlement');
}
