import { all, batch, type SqlValue, stmt } from '../../platform/db.ts';
import { ENVELOPE_SELECT } from './repo-rewrap.ts';
import {
  CAPTURE_TABLE,
  ENVELOPE_TABLES,
  kekColumn,
  type PlaceTable,
  type Raw,
} from './rewrap-tables.ts';

// Raw writes of cron keys.reseal (D19b-03): one literal statement per envelope place, pinned in
// tools/authority-scope-allowlists.ts. Each replaces the whole envelope (KEK, iv, wrapped DEK and
// ciphertext) with one sealed under a fresh DEK, and matches only the exact envelope that was read, so a
// writer that replaced it in between wins and nothing stale is written back. The immutability triggers
// allow this shape only for a row marked in key_reseal_marks with the new ciphertext (0351); a mark is
// inserted and deleted inside the same batch, which D1 runs as one transaction.

/** A row as read for a reseal: the rewrap select's key, envelope and AAD inputs, plus the iv and ciphertext. */
export interface ResealRaw extends Raw {
  iv: ArrayBuffer | number[];
  ciphertext: ArrayBuffer | number[];
}

/** Above every KEK version: the rewrap select's `kek_version < ?` then passes every sealed row. */
const ANY_KEK = Number.MAX_SAFE_INTEGER;

/**
 * The rewrap select of a place with the iv and ciphertext added. Derived, not copied, so the reseal reads
 * the same AAD inputs the rewrap does; a NULL envelope (a tag not yet sealed) is skipped by the `<`.
 */
export function resealSelect(table: PlaceTable): string {
  const sql = ENVELOPE_SELECT[table].replace(
    /\bt\.(hmac_)?wrapped_dek(?: AS wrapped_dek)?/,
    (m, hmac: string | undefined) =>
      `${m}, t.${hmac ?? ''}iv AS iv, t.${hmac ?? ''}ciphertext AS ciphertext`,
  );
  if (!sql.includes(' AS ciphertext')) throw new Error(`no reseal select for ${table}`);
  return sql;
}

export function selectReseal(
  db: D1Database,
  table: PlaceTable,
  after: string | null,
  limit: number,
): Promise<ResealRaw[]> {
  return all<ResealRaw>(db, resealSelect(table), [after ?? '', ANY_KEK, limit]);
}

/** The sealed rows the sweep will visit: every place's envelopes and captured emails with a sealed body. */
export async function countSealed(db: D1Database): Promise<number> {
  // One statement per table in one batch: D1 caps the terms of a compound SELECT below the place count.
  const counts = ENVELOPE_TABLES.map((table) =>
    stmt(
      db,
      table === CAPTURE_TABLE
        ? `SELECT count(*) AS n FROM captured_emails WHERE html GLOB 'enc1:*' OR text GLOB 'enc1:*'`
        : `SELECT count(*) AS n FROM ${table} WHERE ${kekColumn(table)} IS NOT NULL`,
    ),
  );
  let total = 0;
  for (const r of await batch(db, counts))
    total += Number((r.results?.[0] as { n?: number } | undefined)?.n ?? 0);
  return total;
}

/** A reseal: the envelope as read and its replacement. */
export interface Reseal {
  pk: string;
  from: { kek: number; iv: Uint8Array; wrapped: Uint8Array; ciphertext: Uint8Array };
  to: { kek: number; iv: Uint8Array; wrapped: Uint8Array; ciphertext: Uint8Array };
}

const params = (r: Reseal): SqlValue[] => [
  r.to.kek,
  r.to.iv,
  r.to.wrapped,
  r.to.ciphertext,
  r.pk,
  r.from.kek,
  r.from.iv,
  r.from.wrapped,
  r.from.ciphertext,
];

/** One statement per place: `?` are the new envelope, the key, then the envelope as read. */
const CAS: Record<PlaceTable, string> = {
  profile_card_details: `UPDATE profile_card_details SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  person_field_versions: `UPDATE person_field_versions SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  credentials: `UPDATE credentials SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  pass_personalizations: `UPDATE pass_personalizations SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE pass_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING pass_id AS pk`,
  auth_native_flows: `UPDATE auth_native_flows SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  apns_keys: `UPDATE apns_keys SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  connection_oauth_history: `UPDATE connection_oauth_history SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  connection_webhook_retention: `UPDATE connection_webhook_retention SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  connection_webhook_legacy_sources: `UPDATE connection_webhook_legacy_sources SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  wallet_provider_credentials: `UPDATE wallet_provider_credentials SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  wallet_provider_instance_outcomes: `UPDATE wallet_provider_instance_outcomes SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  wallet_google_messages: `UPDATE wallet_google_messages SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  wallet_samsung_fetch_refs: `UPDATE wallet_samsung_fetch_refs SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  wallet_samsung_callback_receipts: `UPDATE wallet_samsung_callback_receipts SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  wallet_google_callback_receipts: `UPDATE wallet_google_callback_receipts SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  pass_credential_transfer_payloads: `UPDATE pass_credential_transfer_payloads SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE transfer_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING transfer_id AS pk`,
  pass_token_seals: `UPDATE pass_token_seals SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE pass_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING pass_id AS pk`,
  pass_rolling: `UPDATE pass_rolling SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE pass_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING pass_id AS pk`,
  pass_scan_code_seals: `UPDATE pass_scan_code_seals SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE pass_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING pass_id AS pk`,
  pass_auth_seals: `UPDATE pass_auth_seals SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE pass_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING pass_id AS pk`,
  bundle_token_seals: `UPDATE bundle_token_seals SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE bundle_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING bundle_id AS pk`,
  join_link_seals: `UPDATE join_link_seals SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE link_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING link_id AS pk`,
  webhook_endpoint_secrets: `UPDATE webhook_endpoint_secrets SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  org_sso_configs: `UPDATE org_sso_configs SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  org_scim_tokens: `UPDATE org_scim_tokens SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  scan_push_subscriptions: `UPDATE scan_push_subscriptions SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  wallet_credential_versions: `UPDATE wallet_credential_versions SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  wallet_provider_accounts: `UPDATE wallet_provider_accounts
    SET hmac_kek_version = ?, hmac_iv = ?, hmac_wrapped_dek = ?, hmac_ciphertext = ?
    WHERE id = ? AND hmac_kek_version = ? AND hmac_iv = ? AND hmac_wrapped_dek = ? AND hmac_ciphertext = ?
    RETURNING id AS pk`,
  nfc_tag_keys: `UPDATE nfc_tag_keys SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  nfc_tag_sun: `UPDATE nfc_tag_sun SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE tag_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING tag_id AS pk`,
  nfc_tag_writes: `UPDATE nfc_tag_writes SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  nfc_tag_programs: `UPDATE nfc_tag_programs SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  // The ciphertext is in R2: the row moves to a new object with its new key data (reseal-signatures.ts).
  scan_agreement_acceptances: `UPDATE scan_agreement_acceptances SET kek_version = ?, iv = ?, wrapped_dek = ?, signature_object = ?, signature_key = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND signature_object IS ?
      AND signature_key IS NOT NULL AND signature_deleted_at IS NULL RETURNING id AS pk`,
  nfc_tag_admin_keys: `UPDATE nfc_tag_admin_keys SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE tag_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING tag_id AS pk`,
  devices: `UPDATE devices SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE rowid = CAST(? AS INTEGER) AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING printf('%020d', rowid) AS pk`,
  registrations: `UPDATE registrations SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE rowid = CAST(? AS INTEGER) AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING printf('%020d', rowid) AS pk`,
  device_pass_devices: `UPDATE device_pass_devices SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE rowid = CAST(? AS INTEGER) AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING printf('%020d', rowid) AS pk`,
  connection_file_keys: `UPDATE connection_file_keys SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE file_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING file_id AS pk`,
  scan_tag_seal_keys: `UPDATE scan_tag_seal_keys SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING id AS pk`,
  scan_offline_seal_keys: `UPDATE scan_offline_seal_keys SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
    WHERE scanner_id = ? AND kek_version = ? AND iv = ? AND wrapped_dek = ? AND ciphertext = ? RETURNING scanner_id AS pk`,
};

/** Whether a place has a reseal statement: the drift test checks every registered place. */
export const hasResealStatement = (table: string): boolean => Object.hasOwn(CAS, table);

/** A signature moving to a new object: the row's key data as read and the replacement. */
export interface SignatureMove {
  pk: string;
  fromObject: string;
  from: { kek: number; iv: Uint8Array; wrapped: Uint8Array };
  to: { kek: number; iv: Uint8Array; wrapped: Uint8Array };
}

/** Moves one acceptance row to its new object when it is still exactly as read; resolves to whether it won. */
export async function resealSignatureRow(
  db: D1Database,
  m: SignatureMove,
  next: { object: string; key: string },
): Promise<boolean> {
  const rows = await all<{ pk: string }>(db, CAS.scan_agreement_acceptances, [
    m.to.kek,
    m.to.iv,
    m.to.wrapped,
    next.object,
    next.key,
    m.pk,
    m.from.kek,
    m.from.iv,
    m.from.wrapped,
    m.fromObject,
  ]);
  return rows.length > 0;
}

/**
 * One D1 batch: for each row a mark then the compare-and-set, then the place's marks are deleted.
 * Returns the keys that were replaced; the rest changed since they were read.
 */
export async function resealRows(
  db: D1Database,
  table: PlaceTable,
  rows: readonly Reseal[],
): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const statements = rows.flatMap((r) => [
    stmt(
      db,
      `INSERT INTO key_reseal_marks (place, pk, ciphertext) VALUES (?, ?, ?)
       ON CONFLICT (place, pk) DO UPDATE SET ciphertext = excluded.ciphertext`,
      [table, r.pk, r.to.ciphertext],
    ),
    stmt(db, CAS[table], params(r)),
  ]);
  statements.push(stmt(db, 'DELETE FROM key_reseal_marks WHERE place = ?', [table]));
  const results = await batch(db, statements);
  const won = new Set<string>();
  for (const r of results) for (const row of r.results ?? []) won.add(String((row as Raw).pk));
  return won;
}

/**
 * Starts a request: writes its cursor unless the stored cursor already belongs to it. True for the one
 * run that won, so overlapping runs record one start.
 */
export async function claimResealCursor(
  db: D1Database,
  key: string,
  cursor: { request: string },
  now: number,
): Promise<boolean> {
  const won = await all<{ key: string }>(
    db,
    `INSERT INTO settings (scope, key, value, updated_at) VALUES ('system', ?, ?, ?)
     ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
     WHERE json_extract(settings.value, '$.request') IS NOT json_extract(excluded.value, '$.request')
     RETURNING key`,
    [key, JSON.stringify(cursor), now],
  );
  return won.length > 0;
}

export interface SignatureRaw {
  pk: string;
  org_id: string;
  signature_object: string;
  kek_version: number;
  wrapped_dek: unknown;
  iv: unknown;
}

/** The live signatures with key data after `after`, in key order. */
export function selectSignatures(
  db: D1Database,
  after: string | null,
  limit: number,
): Promise<SignatureRaw[]> {
  return all<SignatureRaw>(
    db,
    `SELECT id AS pk, org_id, signature_object, kek_version, wrapped_dek, iv FROM scan_agreement_acceptances
      WHERE id > ? AND kek_version IS NOT NULL AND signature_object IS NOT NULL AND signature_key IS NOT NULL AND signature_deleted_at IS NULL
      ORDER BY id LIMIT ?`,
    [after ?? '', limit],
  );
}

/** The object an acceptance's signature is in now, or null when the row is gone or has none. */
export async function signatureObjectOf(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT signature_object FROM scan_agreement_acceptances WHERE id = ? AND org_id = ?')
    .bind(id, orgId)
    .first<{ signature_object: string | null }>();
  return row?.signature_object ?? null;
}
