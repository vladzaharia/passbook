import type { Mode } from '../../../shared/contracts/common.ts';
import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  type KekRing,
} from '../../platform/crypto.ts';
import { all, batch, first, run } from '../../platform/db.ts';
import type { PushKeys } from './push-webpush.ts';
import { STAFF_IDLE_MS, STAFF_MAX_MS } from './staff-limits.ts';

const KIND = 'scan_push';

/** One envelope seals the endpoint and keys together; the AAD pins it to the row id and org. */
export const seal = (ring: KekRing, id: string, orgId: string, text: string): Promise<Envelope> =>
  encryptSecret(ring, text, credentialAad(id, orgId, KIND));

const bytes = (v: unknown): Uint8Array =>
  v instanceof Uint8Array
    ? v
    : v instanceof ArrayBuffer
      ? new Uint8Array(v)
      : Uint8Array.from(v as number[]);

export const open = (ring: KekRing, row: PushRow): Promise<string> =>
  decryptSecretText(
    ring,
    {
      kekVersion: row.kek_version,
      iv: bytes(row.iv),
      wrappedDek: bytes(row.wrapped_dek),
      ciphertext: bytes(row.ciphertext),
    },
    credentialAad(row.id, row.org_id, KIND),
  );

export interface PushRow {
  id: string;
  org_id: string;
  scanner_id: string;
  kek_version: number;
  iv: unknown;
  wrapped_dek: unknown;
  ciphertext: unknown;
  failures: number;
}

export type { PushKeys };

export async function upsertSubscription(
  db: D1Database,
  row: {
    id: string;
    orgId: string;
    mode: Mode;
    scannerId: string;
    staffId: string;
    envelope: Envelope;
    now: number;
  },
): Promise<void> {
  // Replace the row: the sealed data is bound to the id (AAD), so the id must be the new one.
  await batch(db, [
    db
      .prepare(
        'DELETE FROM scan_push_subscriptions WHERE org_id = ?1 AND scanner_id = ?2 AND staff_id = ?3',
      )
      .bind(row.orgId, row.scannerId, row.staffId),
    db
      .prepare(
        `INSERT INTO scan_push_subscriptions (id, org_id, mode, scanner_id, staff_id, kek_version, iv, wrapped_dek, ciphertext, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
      .bind(
        row.id,
        row.orgId,
        row.mode,
        row.scannerId,
        row.staffId,
        row.envelope.kekVersion,
        row.envelope.iv,
        row.envelope.wrappedDek,
        row.envelope.ciphertext,
        row.now,
      ),
  ]);
}

export const hasSubscription = async (
  db: D1Database,
  orgId: string,
  scannerId: string,
  staffId: string,
): Promise<boolean> =>
  !!(await first(
    db,
    'SELECT 1 AS x FROM scan_push_subscriptions WHERE org_id = ?1 AND scanner_id = ?2 AND staff_id = ?3',
    [orgId, scannerId, staffId],
  ));

export const deleteSubscription = async (
  db: D1Database,
  orgId: string,
  scannerId: string,
  staffId: string,
): Promise<void> => {
  await run(
    db,
    'DELETE FROM scan_push_subscriptions WHERE org_id = ?1 AND scanner_id = ?2 AND staff_id = ?3',
    [orgId, scannerId, staffId],
  );
};

export const deleteById = async (db: D1Database, orgId: string, id: string): Promise<void> => {
  await run(db, 'DELETE FROM scan_push_subscriptions WHERE org_id = ?1 AND id = ?2', [orgId, id]);
};

/**
 * The subscriptions that may be told: the scanner is still paired, in this session, signed in as the
 * subscribed person, whose binding has not ended (epoch, idle, lifetime), who is enabled and can answer (desk or manager), and has not turned alerts off.
 */
export const responderSubscriptions = (
  db: D1Database,
  at: { orgId: string; mode: Mode; sessionId: string; excludeScannerId: string; now: number },
): Promise<PushRow[]> =>
  all<PushRow>(
    db,
    `SELECT p.id, p.org_id, p.scanner_id, p.kek_version, p.iv, p.wrapped_dek, p.ciphertext, p.failures
       FROM scan_push_subscriptions p
       JOIN scanners s ON s.id = p.scanner_id AND s.org_id = p.org_id AND s.mode = p.mode
       JOIN scanning_devices d ON d.scanner_id = s.id AND d.org_id = s.org_id
       JOIN scan_staff st ON st.id = p.staff_id AND st.org_id = p.org_id
      WHERE p.org_id = ?1 AND p.mode = ?2 AND d.session_id = ?3 AND p.scanner_id <> ?4
        AND s.revoked_at IS NULL AND s.token_hash IS NOT NULL AND s.staff_id = p.staff_id
        AND s.device_role = 'scan' AND (s.alerts IS NULL OR s.alerts <> 'off')
        AND st.disabled_at IS NULL AND st.role IN ('desk', 'manager')
        AND st.auth_epoch = s.staff_auth_epoch
        AND s.staff_seen_at >= ?5 AND COALESCE(s.staff_until, s.staff_since + ?6) >= ?7`,
    [
      at.orgId,
      at.mode,
      at.sessionId,
      at.excludeScannerId,
      at.now - STAFF_IDLE_MS,
      STAFF_MAX_MS,
      at.now,
    ],
  );

export const markOk = async (db: D1Database, id: string, now: number): Promise<void> => {
  await run(db, 'UPDATE scan_push_subscriptions SET last_ok_at = ?2, failures = 0 WHERE id = ?1', [
    id,
    now,
  ]);
};

/** Returns the failure count after this one. */
export const markFailed = async (db: D1Database, id: string): Promise<number> =>
  (
    await first<{ failures: number }>(
      db,
      'UPDATE scan_push_subscriptions SET failures = failures + 1 WHERE id = ?1 RETURNING failures',
      [id],
    )
  )?.failures ?? 0;
