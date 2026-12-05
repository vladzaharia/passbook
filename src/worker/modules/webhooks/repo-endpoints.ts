import type { Mode } from '../../../shared/contracts/common.ts';
import type {
  WebhookApiVersion,
  WebhookEndpointStatus,
} from '../../../shared/contracts/webhooks.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { AuthorityError } from '../../platform/authority-error.ts';
import { all, first } from '../../platform/db.ts';
import { entitled, withinLimit } from '../../platform/entitlements.ts';
import type { FeedFence } from './repo-feed.ts';

export interface EndpointRow {
  id: string;
  orgId: string;
  mode: Mode;
  url: string;
  description: string;
  eventTypes: string[];
  templateIds: string[] | null;
  apiVersion: WebhookApiVersion;
  status: WebhookEndpointStatus;
  /** `capture` stores the signed request in the developer org and sends nothing. */
  target: 'url' | 'capture';
  disabledAt: number | null;
  failingSince: number | null;
  consecutiveFailures: number;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  /** HTTP status of the newest attempted delivery; null for none or no response. */
  lastStatus: number | null;
  /** When the current signing secret was made, and until when a rotated one still signs. */
  secretCreatedAt: number | null;
  previousSecretExpiresAt: number | null;
  /** The Zapier connection that owns it (its url and owner never change); null for the org's own. */
  ownerConnectionId: string | null;
  /** Why it is disabled: `revoked` (the connection's key ended), `plan`, or `failures`. */
  disabledReason: 'revoked' | 'plan' | 'failures' | null;
  /** The last time the receiver proved it holds the secret; null until then and after a URL change. */
  verifiedAt: number | null;
  /** The last failed challenge made at delivery time. */
  verifyFailedAt: number | null;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
}

interface Raw {
  id: string;
  org_id: string;
  mode: Mode;
  url: string;
  description: string;
  event_types: string;
  template_ids: string | null;
  api_version: WebhookApiVersion;
  status: WebhookEndpointStatus;
  target: 'url' | 'capture';
  disabled_at: number | null;
  failing_since: number | null;
  consecutive_failures: number;
  last_success_at: number | null;
  last_failure_at: number | null;
  last_status?: number | null;
  secret_created_at?: number | null;
  previous_secret_expires_at?: number | null;
  owner_connection_id: string | null;
  disabled_reason: 'revoked' | 'plan' | 'failures' | null;
  verified_at: number | null;
  verify_failed_at: number | null;
  created_by: string | null;
  created_at: number;
  updated_at: number;
}

const COLUMNS = `id, org_id, mode, url, description, event_types, template_ids, api_version, status,
  target, disabled_at, failing_since, consecutive_failures, last_success_at, last_failure_at,
  owner_connection_id, disabled_reason, verified_at, verify_failed_at, created_by, created_at, updated_at`;

/** Newest attempted delivery by the primary key (endpoint_id, event_seq): no scan of the backlog. */
const WITH_STATUS = `${COLUMNS}, (SELECT d.last_status FROM webhook_deliveries d
  WHERE d.endpoint_id = webhook_endpoints.id AND d.last_attempt_at IS NOT NULL
  ORDER BY d.event_seq DESC LIMIT 1) AS last_status,
  (SELECT s.created_at FROM webhook_endpoint_secrets s
    WHERE s.endpoint_id = webhook_endpoints.id AND s.expires_at IS NULL) AS secret_created_at,
  (SELECT MAX(s.expires_at) FROM webhook_endpoint_secrets s
    WHERE s.endpoint_id = webhook_endpoints.id) AS previous_secret_expires_at`;

function endpointOf(r: Raw): EndpointRow {
  return {
    id: r.id,
    orgId: r.org_id,
    mode: r.mode,
    url: r.url,
    description: r.description,
    eventTypes: JSON.parse(r.event_types) as string[],
    templateIds: r.template_ids ? (JSON.parse(r.template_ids) as string[]) : null,
    apiVersion: r.api_version,
    status: r.status,
    target: r.target,
    disabledAt: r.disabled_at,
    failingSince: r.failing_since,
    consecutiveFailures: r.consecutive_failures,
    lastSuccessAt: r.last_success_at,
    lastFailureAt: r.last_failure_at,
    lastStatus: r.last_status ?? null,
    secretCreatedAt: r.secret_created_at ?? null,
    previousSecretExpiresAt: r.previous_secret_expires_at ?? null,
    ownerConnectionId: r.owner_connection_id,
    disabledReason: r.disabled_reason,
    verifiedAt: r.verified_at,
    verifyFailedAt: r.verify_failed_at,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** By id, fenced by the caller's org and mode: another tenant's endpoint reads as absent. */
export async function getEndpoint(
  db: D1Database,
  fence: FeedFence,
  id: string,
): Promise<EndpointRow | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${WITH_STATUS} FROM webhook_endpoints WHERE id = ? AND org_id = ? AND mode = ?`,
    [id, fence.orgId, fence.mode],
  );
  return row ? endpointOf(row) : null;
}

/** The org's own endpoints (`none`, at most the plan's cap), or one connection's (at most 100), oldest first. */
export async function listEndpoints(
  db: D1Database,
  fence: FeedFence,
  owner: 'none' | string = 'none',
): Promise<EndpointRow[]> {
  const rows = await all<Raw>(
    db,
    `SELECT ${WITH_STATUS} FROM webhook_endpoints WHERE org_id = ? AND mode = ?
       AND owner_connection_id ${owner === 'none' ? 'IS NULL' : '= ?'}
     ORDER BY created_at, id LIMIT ${owner === 'none' ? 10 : 100}`,
    owner === 'none' ? [fence.orgId, fence.mode] : [fence.orgId, fence.mode, owner],
  );
  return rows.map(endpointOf);
}

/** Endpoints are per org and mode: any other grant scope would drop the mode fence or the org fence. */
export function assertOrgModeGrant(g: Grant): void {
  if (g.scope !== 'org_mode')
    throw new AuthorityError('GRANT_BAD_PURPOSE', 'Webhook writes need an org_mode grant.');
}

/** Endpoints need the plan's webhooks feature. */
export const webhooksIncluded = (): Check => entitled('webhooks');

/**
 * An endpoint takes a slot of the `webhooks.endpoints` limit, counted across the org's modes. A connection's
 * own endpoints (Zapier hooks) do not count: the connection slot already pays for them.
 */
export const endpointSlot = (): Check =>
  withinLimit(
    'webhooks.endpoints',
    'SELECT COUNT(*) FROM webhook_endpoints we WHERE we.org_id = {org} AND we.owner_connection_id IS NULL',
  );

export interface NewEndpoint {
  id: string;
  url: string;
  description: string;
  eventTypes: readonly string[];
  templateIds: readonly string[] | null;
  apiVersion: WebhookApiVersion;
  /** Default `url`. A capture endpoint is made only through `capture.ts`. */
  target?: 'url' | 'capture';
  /** The connection this endpoint belongs to; its url and owner never change. */
  ownerConnectionId?: string;
  createdBy: string | null;
  now: number;
}

/** The grant supplies the org and mode. An 11th endpoint aborts in the cap trigger. */
export function insertEndpoint(g: Grant, e: NewEndpoint): GrantedStatement {
  assertOrgModeGrant(g);
  return g.insertSelect(
    'webhook_endpoints',
    [
      'id',
      'url',
      'description',
      'event_types',
      'template_ids',
      'api_version',
      'target',
      'owner_connection_id',
      'created_by',
      'created_at',
      'updated_at',
    ],
    [
      e.id,
      e.url,
      e.description,
      JSON.stringify(e.eventTypes),
      e.templateIds ? JSON.stringify(e.templateIds) : null,
      e.apiVersion,
      e.target ?? 'url',
      e.ownerConnectionId ?? null,
      e.createdBy,
      e.now,
      e.now,
    ],
    { returning: ['id'] },
  );
}

export interface EndpointChanges {
  url?: string;
  description?: string;
  eventTypes?: readonly string[];
  templateIds?: readonly string[] | null;
  apiVersion?: WebhookApiVersion;
  /** The URL changed: the receiver must prove the secret again. */
  unverify?: boolean;
  /** A manager resumes (`active`) or pauses; the counters reset on a resume. */
  status?: 'active' | 'paused';
}

export function updateEndpoint(
  g: Grant,
  id: string,
  c: EndpointChanges,
  now: number,
): GrantedStatement {
  assertOrgModeGrant(g);
  const set: Record<string, string | number | null> = { updated_at: now };
  if (c.url !== undefined) set.url = c.url;
  if (c.description !== undefined) set.description = c.description;
  if (c.eventTypes !== undefined) set.event_types = JSON.stringify(c.eventTypes);
  if (c.templateIds !== undefined)
    set.template_ids = c.templateIds ? JSON.stringify(c.templateIds) : null;
  if (c.apiVersion !== undefined) set.api_version = c.apiVersion;
  if (c.unverify) {
    set.verified_at = null;
    set.verify_failed_at = null;
  }
  if (c.status !== undefined) {
    set.status = c.status;
    set.disabled_at = null;
    set.disabled_reason = null;
    if (c.status === 'active') {
      set.consecutive_failures = 0;
      set.failing_since = null;
    }
  }
  // `require: 'one'`: an endpoint outside the tenant aborts the batch (authority_denied:lineage), audit included.
  return g.update('webhook_endpoints', { where: { id }, set, require: 'one', returning: ['id'] });
}

/** The receiver at `url` passed a challenge a manager asked for; a URL changed meanwhile matches nothing. */
export function markVerified(g: Grant, id: string, url: string, now: number): GrantedStatement {
  assertOrgModeGrant(g);
  return g.update('webhook_endpoints', {
    where: { id, url },
    set: { verified_at: now, verify_failed_at: null },
    require: 'one',
    returning: ['id'],
  });
}

/** Deliveries, attempts and secrets go by cascade. */
export function deleteEndpoint(g: Grant, id: string): GrantedStatement {
  assertOrgModeGrant(g);
  return g.delete('webhook_endpoints', { where: { id }, require: 'one', returning: ['id'] });
}

/** The org and mode a stored endpoint belongs to, for by-id routes that authorize against it. */
export async function locateEndpoint(
  db: D1Database,
  id: string,
): Promise<{ orgId: string; mode: Mode } | null> {
  const row = await first<{ org_id: string; mode: Mode }>(
    db,
    'SELECT org_id, mode FROM webhook_endpoints WHERE id = ?',
    [id],
  );
  return row ? { orgId: row.org_id, mode: row.mode } : null;
}
