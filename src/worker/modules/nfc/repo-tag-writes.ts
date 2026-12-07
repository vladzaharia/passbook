import type { Mode } from '../../../shared/contracts/common.ts';
import type { TagLock, TagWriteTier } from '../../../shared/contracts/nfc-tag-writes.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { all, first } from '../../platform/db.ts';
import { type EnvelopeRaw, envelopeOf } from './keyset-seal.ts';

export type WriteState = 'started' | 'completed' | 'aborted' | 'expired';

export interface WriteRow {
  id: string;
  orgId: string;
  mode: Mode;
  state: WriteState;
  tier: TagWriteTier;
  lock: TagLock;
  /** The lock the tag recorded at completion; null while the write is not completed. */
  lockApplied: TagLock | null;
  actorKey: string;
  scannerId: string | null;
  staffId: string | null;
  tagRef: string;
  hint: string;
  refHash: string | null;
  chip: string | null;
  passId: string | null;
  scope: 'pass' | 'user' | null;
  typeId: string | null;
  password: Envelope | null;
  jobId: string | null;
  tagId: string | null;
  refusal: string | null;
  expiresAt: number;
}

interface Raw {
  id: string;
  org_id: string;
  mode: Mode;
  state: WriteState;
  tier: TagWriteTier;
  lock: TagLock;
  lock_applied: TagLock | null;
  actor_key: string;
  scanner_id: string | null;
  staff_id: string | null;
  tag_ref: string;
  hint: string;
  ref_hash: string | null;
  chip: string | null;
  pass_id: string | null;
  scope: 'pass' | 'user' | null;
  type_id: string | null;
  kek_version: number | null;
  iv: EnvelopeRaw['iv'] | null;
  wrapped_dek: EnvelopeRaw['wrapped_dek'] | null;
  ciphertext: EnvelopeRaw['ciphertext'] | null;
  job_id: string | null;
  tag_id: string | null;
  refusal: string | null;
  expires_at: number;
}

const COLUMNS = `id, org_id, mode, state, tier, lock, lock_applied, actor_key, scanner_id, staff_id, tag_ref, hint, ref_hash,
  chip, pass_id, scope, type_id, kek_version, iv, wrapped_dek, ciphertext, job_id, tag_id, refusal, expires_at`;

const rowOf = (r: Raw): WriteRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  state: r.state,
  tier: r.tier,
  lock: r.lock,
  lockApplied: r.lock_applied,
  actorKey: r.actor_key,
  scannerId: r.scanner_id,
  staffId: r.staff_id,
  tagRef: r.tag_ref,
  hint: r.hint,
  refHash: r.ref_hash,
  chip: r.chip,
  passId: r.pass_id,
  scope: r.scope,
  typeId: r.type_id,
  password:
    r.kek_version === null
      ? null
      : envelopeOf({
          kek_version: r.kek_version,
          iv: r.iv as EnvelopeRaw['iv'],
          wrapped_dek: r.wrapped_dek as EnvelopeRaw['wrapped_dek'],
          ciphertext: r.ciphertext as EnvelopeRaw['ciphertext'],
        }),
  jobId: r.job_id,
  tagId: r.tag_id,
  refusal: r.refusal,
  expiresAt: r.expires_at,
});

/** A write of this tenant. Another tenant's id reads as no row. */
export async function writeById(
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<WriteRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_writes WHERE id = ? AND org_id = ? AND mode = ?`,
    [id, orgId, mode],
  );
  return r && rowOf(r);
}

/** A start this actor already made with this key. */
export async function writeByIdem(
  db: D1Database,
  orgId: string,
  mode: Mode,
  actorKey: string,
  idem: string,
): Promise<WriteRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_writes WHERE org_id = ? AND mode = ? AND actor_key = ? AND idem_key = ?`,
    [orgId, mode, actorKey, idem],
  );
  return r && rowOf(r);
}

/** The tag's one open hold, expired or not. */
export async function openWrite(
  db: D1Database,
  orgId: string,
  mode: Mode,
  tagRef: string,
): Promise<WriteRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_writes WHERE org_id = ? AND mode = ? AND tag_ref = ? AND state = 'started'`,
    [orgId, mode, tagRef],
  );
  return r && rowOf(r);
}

/** Rows of this tag that still hold a seal, newest first. */
export async function sealedWrites(
  db: D1Database,
  orgId: string,
  mode: Mode,
  tagRef: string,
): Promise<WriteRow[]> {
  const rows = await all<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_writes WHERE org_id = ? AND mode = ? AND tag_ref = ? AND kek_version IS NOT NULL
     ORDER BY created_at DESC, id DESC`,
    [orgId, mode, tagRef],
  );
  return rows.map(rowOf);
}

/** The lock the tag's row records, or null when the tag is not known. */
export async function recordedLock(
  db: D1Database,
  orgId: string,
  mode: Mode,
  tagRef: string,
): Promise<TagLock | null> {
  const r = await first<{ lock: TagLock }>(
    db,
    'SELECT lock FROM nfc_tags WHERE org_id = ? AND mode = ? AND tag_ref = ?',
    [orgId, mode, tagRef],
  );
  return r?.lock ?? null;
}

export interface NewWrite {
  id: string;
  tier: TagWriteTier;
  lock: TagLock;
  actorType: 'scanner' | 'api_key' | 'user';
  actorKey: string;
  scannerId: string | null;
  staffId: string | null;
  tagRef: string;
  hint: string;
  refHash: string | null;
  chip: string | null;
  passId: string | null;
  scope: 'pass' | 'user' | null;
  typeId: string | null;
  idem: string;
  /** The tag job this item belongs to; null for a write started outside a job. */
  jobId?: string | null;
  password: Envelope | null;
  now: number;
  expiresAt: number;
}

/** A fresh started row. A second open row for the tag, or a repeated idem key, is a unique violation. */
export function insertWrite(g: Grant, w: NewWrite): GrantedStatement {
  const row = {
    id: w.id,
    state: 'started',
    tier: w.tier,
    lock: w.lock,
    actor_type: w.actorType,
    actor_key: w.actorKey,
    scanner_id: w.scannerId,
    staff_id: w.staffId,
    tag_ref: w.tagRef,
    hint: w.hint,
    ref_hash: w.refHash,
    chip: w.chip,
    pass_id: w.passId,
    scope: w.scope,
    type_id: w.typeId,
    idem_key: w.idem,
    job_id: w.jobId ?? null,
    kek_version: w.password?.kekVersion ?? null,
    iv: w.password?.iv ?? null,
    wrapped_dek: w.password?.wrappedDek ?? null,
    ciphertext: w.password?.ciphertext ?? null,
    created_at: w.now,
    updated_at: w.now,
    expires_at: w.expiresAt,
  };
  return g.insertSelect('nfc_tag_writes', Object.keys(row), Object.values(row), {
    returning: ['id'],
  });
}

/** One compare-and-set from `started`. A call that lost the race changes nothing. */
export function endWrite(
  g: Grant,
  id: string,
  to: Exclude<WriteState, 'started'>,
  now: number,
  extra: {
    tagId?: string;
    bindingId?: string;
    refusal?: string | null;
    chip?: string | null;
    lockApplied?: TagLock;
  } = {},
): GrantedStatement {
  const set: Record<string, string | number | null> = { state: to, updated_at: now };
  if (extra.tagId !== undefined) set.tag_id = extra.tagId;
  if (extra.bindingId !== undefined) set.binding_id = extra.bindingId;
  if (extra.refusal !== undefined) set.refusal = extra.refusal;
  if (extra.chip !== undefined) set.chip = extra.chip;
  if (extra.lockApplied !== undefined) set.lock_applied = extra.lockApplied;
  return g.update('nfc_tag_writes', { set, where: { id, state: 'started' }, returning: ['id'] });
}

/** The `tag_ref` of the tag whose written link carries this ref hash, in this tenant. */
export async function tagRefByRefHash(
  db: D1Database,
  orgId: string,
  mode: Mode,
  hash: string,
): Promise<string | null> {
  const r = await first<{ tag_ref: string }>(
    db,
    `SELECT tag_ref FROM nfc_tags WHERE org_id = ? AND mode = ? AND ref_hash = ?`,
    [orgId, mode, hash],
  );
  return r?.tag_ref ?? null;
}

/** The pass a tag is bound to now, or null while it is unbound (or unknown). */
export async function boundPassOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  tagRef: string,
): Promise<string | null> {
  const r = await first<{ pass_id: string }>(
    db,
    `SELECT b.pass_id FROM nfc_tags t JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL
     WHERE t.org_id = ? AND t.mode = ? AND t.tag_ref = ? LIMIT 1`,
    [orgId, mode, tagRef],
  );
  return r?.pass_id ?? null;
}

/** The tags of this job whose retained (foreign) seals were opened and that are not completed yet: what the §4.1 cap counts. */
export async function foreignOpenedRefs(
  db: D1Database,
  orgId: string,
  mode: Mode,
  jobId: string,
): Promise<string[]> {
  const rows = await all<{ tag_ref: string }>(
    db,
    `SELECT DISTINCT w.tag_ref FROM nfc_tag_writes w
     JOIN audit_log a ON a.target_id = w.id AND a.action = 'tag.password.opened'
     WHERE w.org_id = ? AND w.mode = ? AND w.job_id = ? AND json_extract(a.detail, '$.source') = 'retained'
       AND NOT EXISTS (SELECT 1 FROM nfc_tag_writes c WHERE c.org_id = w.org_id AND c.mode = w.mode AND c.job_id = w.job_id
       AND c.tag_ref = w.tag_ref AND c.state = 'completed')`,
    [orgId, mode, jobId],
  );
  return rows.map((r) => r.tag_ref);
}

/** Whether this job already completed a write of this tag: one tag counts once. */
export async function jobWroteRef(
  db: D1Database,
  orgId: string,
  mode: Mode,
  jobId: string,
  ref: string,
): Promise<boolean> {
  const r = await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM nfc_tag_writes WHERE org_id = ? AND mode = ? AND job_id = ? AND tag_ref = ? AND state = 'completed' LIMIT 1`,
    [orgId, mode, jobId, ref],
  );
  return r !== null;
}
