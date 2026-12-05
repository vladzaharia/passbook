import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first, run } from '../../platform/db.ts';

let counter = 0;
/** A verification far ahead: the receiver challenge (#1064) never comes due in a test. */
export const VERIFIED_AHEAD = 4_102_444_800_000;

export interface EndpointSeed {
  orgId: string;
  mode?: Mode;
  eventTypes?: string[];
  templateIds?: string[] | null;
  status?: 'active' | 'paused' | 'disabled';
  url?: string;
  /** Default: verified far ahead, so delivery tests are not held for a challenge. `null` is unverified. */
  verifiedAt?: number | null;
}

/** A raw endpoint row, as the migration allows it. Tests only: the app writes through a grant. */
export async function seedEndpoint(db: D1Database, seed: EndpointSeed): Promise<string> {
  const id = `ep-${++counter}-${Math.random().toString(36).slice(2, 8)}`;
  const status = seed.status ?? 'active';
  await run(
    db,
    `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, template_ids, api_version,
       status, disabled_at, verified_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '2026-11-20', ?, ?, ?, 1, 1)`,
    [
      id,
      seed.orgId,
      seed.mode ?? 'live',
      seed.url ?? `https://hooks.example.com/${id}`,
      JSON.stringify(seed.eventTypes ?? ['pass.issued']),
      seed.templateIds ? JSON.stringify(seed.templateIds) : null,
      status,
      status === 'disabled' ? 1 : null,
      seed.verifiedAt === undefined ? VERIFIED_AHEAD : seed.verifiedAt,
    ],
  );
  return id;
}

/** Marks an endpoint made through the API as verified, so its deliveries are not held for a challenge. */
export const markVerified = (db: D1Database, endpointId: string) =>
  run(db, 'UPDATE webhook_endpoints SET verified_at = ? WHERE id = ?', [
    VERIFIED_AHEAD,
    endpointId,
  ]);

export const ALL_TYPES = [
  'pass.issued',
  'pass.updated',
  'pass.voided',
  'pass.unvoided',
  'pass.removed',
  'pass.restored',
  'pass.installed',
  'pass.uninstalled',
  'pass.scanned',
  'pass.scan_refused',
  'pass.scan_undone',
  'push.failed',
  'email.failed',
];

export interface FeedRowOut {
  seq: number;
  event_id: string;
  org_id: string;
  mode: 'live' | 'test';
  pass_id: string | null;
  template_id: string | null;
  connection_id: string | null;
  external_id: string | null;
  type: string;
  kind: string;
  device: string | null;
  device_count: number | null;
  actor_type: string | null;
  data: string;
  at: number;
}

export const feedOf = (db: D1Database, passId: string) =>
  all<FeedRowOut>(
    db,
    `SELECT seq, event_id, org_id, mode, pass_id, template_id, connection_id, external_id, type, kind, device,
       device_count, actor_type, data, at
     FROM event_feed WHERE pass_id = ? ORDER BY seq`,
    [passId],
  );

export const deliveriesOf = (db: D1Database, endpointId: string) =>
  all<{ event_seq: number; org_id: string; mode: string; state: string }>(
    db,
    'SELECT event_seq, org_id, mode, state FROM webhook_deliveries WHERE endpoint_id = ? ORDER BY event_seq',
    [endpointId],
  );

export const countOf = async (db: D1Database, table: string, where = '1 = 1') =>
  (await first<{ n: number }>(db, `SELECT count(*) AS n FROM ${table} WHERE ${where}`))?.n ?? 0;
