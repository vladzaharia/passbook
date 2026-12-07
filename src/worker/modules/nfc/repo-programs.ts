import type { Mode } from '../../../shared/contracts/common.ts';
import type { TagProgramState } from '../../../shared/contracts/nfc-tag-programs.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import type { Principal } from '../../platform/authority-principal.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type EnvelopeRaw, envelopeOf } from './keyset-seal.ts';
import type { ProgramRelay } from './program-seal.ts';

/** Who programs: a scanner (with the staff member signed in) or an API key's own reader. */
export interface ProgramActor {
  type: 'scanner' | 'api_key';
  /** The scanner id or the API key id. */
  id: string;
  staffId: string | null;
  /** The admin who acts through a managed device; audited, never a hold identity. */
  userId?: string | null;
}

/**
 * What a caller proves: the tenant, the principal of its grant and the checks that keep it live (scanner and
 * staff epochs, the capability). The device routes build it from the scan actor; the service never reads a
 * request.
 */
export interface ProgramAuthority {
  orgId: string;
  mode: Mode;
  principal: Principal;
  checks: Check[];
  actor: ProgramActor;
  /** The one keyset this caller may program on (a station key); null or absent: any programmable keyset of the org. */
  keysetId?: string;
  /** How the call is relayed; set by the routes, audited with every program event. */
  relay?: ProgramRelay;
  /** May continue another actor's hold, and release keys another actor released: a signed-in Manager. */
  manager: boolean;
  /** The tag job this call runs under; every scanner call has one. */
  jobId?: string;
  /** The job's kind: a `key` job may start a blank on a page-keying keyset, and no other call may. */
  jobKind?: 'write' | 'spares' | 'rekey' | 'key';
  /** A `key` job's keying row and the transport it started with. */
  keying?: { id: string; transport: string; programId: string | null };
  /** The job's creator: the audit principal of a job's events, the device riding in the detail. */
  creator?: { type: 'user' | 'api_key'; id: string };
  /** What the actor may assign: to a pass, and to a person. The bind checks them. */
  rights: { assign: boolean; assignAll: boolean };
}

export interface ProgramRow {
  id: string;
  orgId: string;
  mode: Mode;
  keysetId: string;
  keyVersion: number;
  tagRef: string;
  hint: string;
  actorKey: string;
  purpose: 'blank' | 'rekey' | 'reset';
  state: TagProgramState;
  step: 'auth' | 'reauth' | 'probe' | 'result' | 'done';
  attempts: number;
  errorCode: string | null;
  refusal: string | null;
  releasedBy: string | null;
  intended: Envelope | null;
  session: Envelope | null;
  tagId: string | null;
  bindingId: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

interface Raw {
  id: string;
  org_id: string;
  mode: Mode;
  keyset_id: string;
  key_version: number;
  tag_ref: string;
  hint: string;
  actor_key: string;
  purpose: ProgramRow['purpose'];
  state: TagProgramState;
  step: ProgramRow['step'];
  attempts: number;
  error_code: string | null;
  refusal: string | null;
  released_by: string | null;
  kek_version: number | null;
  iv: EnvelopeRaw['iv'] | null;
  wrapped_dek: EnvelopeRaw['wrapped_dek'] | null;
  ciphertext: EnvelopeRaw['ciphertext'] | null;
  sess_kek_version: number | null;
  sess_iv: EnvelopeRaw['iv'] | null;
  sess_wrapped_dek: EnvelopeRaw['wrapped_dek'] | null;
  sess_ciphertext: EnvelopeRaw['ciphertext'] | null;
  tag_id: string | null;
  binding_id: string | null;
  created_at: number;
  updated_at: number;
  expires_at: number;
}

const COLUMNS = `id, org_id, mode, keyset_id, key_version, tag_ref, hint, actor_key, purpose, state, step, attempts,
  error_code, refusal, released_by, kek_version, iv, wrapped_dek, ciphertext, sess_kek_version, sess_iv, sess_wrapped_dek, sess_ciphertext,
  tag_id, binding_id, created_at, updated_at, expires_at`;

const rowOf = (r: Raw): ProgramRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  keysetId: r.keyset_id,
  keyVersion: r.key_version,
  tagRef: r.tag_ref,
  hint: r.hint,
  actorKey: r.actor_key,
  purpose: r.purpose,
  state: r.state,
  step: r.step,
  attempts: r.attempts,
  errorCode: r.error_code,
  refusal: r.refusal,
  releasedBy: r.released_by,
  intended:
    r.kek_version === null
      ? null
      : envelopeOf({
          kek_version: r.kek_version,
          iv: r.iv as EnvelopeRaw['iv'],
          wrapped_dek: r.wrapped_dek as EnvelopeRaw['wrapped_dek'],
          ciphertext: r.ciphertext as EnvelopeRaw['ciphertext'],
        }),
  session:
    r.sess_kek_version === null
      ? null
      : envelopeOf({
          kek_version: r.sess_kek_version,
          iv: r.sess_iv as EnvelopeRaw['iv'],
          wrapped_dek: r.sess_wrapped_dek as EnvelopeRaw['wrapped_dek'],
          ciphertext: r.sess_ciphertext as EnvelopeRaw['ciphertext'],
        }),
  tagId: r.tag_id,
  bindingId: r.binding_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  expiresAt: r.expires_at,
});

/** A program of this tenant. Another tenant's id reads as no row. */
export async function programById(
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<ProgramRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_programs WHERE id = ? AND org_id = ? AND mode = ?`,
    [id, orgId, mode],
  );
  return r && rowOf(r);
}

/** The tag's one unresolved row: open, abandoned, or failed with keys. A failed row that never held keys is not one. */
export async function unresolvedByRef(
  db: D1Database,
  orgId: string,
  mode: Mode,
  ref: string,
): Promise<ProgramRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_programs WHERE org_id = ? AND mode = ? AND tag_ref = ?
       AND (state IN ('started', 'scripted', 'interrupted', 'abandoned') OR (state = 'failed' AND kek_version IS NOT NULL))`,
    [orgId, mode, ref],
  );
  return r && rowOf(r);
}

/** Programs this actor has open (started or scripted) right now. */
export async function openProgramCount(
  db: D1Database,
  orgId: string,
  mode: Mode,
  actor: ProgramActor,
  now: number,
): Promise<number> {
  const r = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM nfc_tag_programs
      WHERE org_id = ? AND mode = ? AND actor_key = ? AND state IN ('started', 'scripted') AND expires_at > ?`,
    [orgId, mode, `${actor.type}:${actor.id}`, now],
  );
  return r?.n ?? 0;
}

/** A start this actor already made with this key. */
export async function programByIdem(
  db: D1Database,
  orgId: string,
  mode: Mode,
  actorKey: string,
  idem: string,
): Promise<ProgramRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_programs WHERE org_id = ? AND mode = ? AND actor_key = ? AND idem_key = ?`,
    [orgId, mode, actorKey, idem],
  );
  return r && rowOf(r);
}

export interface ProgramKeyset {
  id: string;
  slug: string;
  typeId: string | null;
  perTag: boolean;
  programmable: boolean;
  disabled: boolean;
  /** Keyed by a job from a blank tag, never at a station. */
  pageKeying: boolean;
}

export async function programKeyset(
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<ProgramKeyset | null> {
  const r = await first<{
    id: string;
    slug: string;
    type_id: string | null;
    per_tag: number;
    programmable: number;
    disabled_at: number | null;
    page_keying: number;
  }>(
    db,
    `SELECT id, slug, type_id, per_tag, programmable, disabled_at, page_keying FROM nfc_tag_keysets
      WHERE id = ? AND org_id = ? AND mode = ?`,
    [id, orgId, mode],
  );
  return (
    r && {
      id: r.id,
      slug: r.slug,
      typeId: r.type_id,
      perTag: r.per_tag === 1,
      programmable: r.programmable === 1,
      disabled: r.disabled_at !== null,
      pageKeying: r.page_keying === 1,
    }
  );
}

/** The org's only live programmable keyset in this mode, when the request names none. Null if there is not exactly one. */
export async function onlyProgrammableKeyset(
  db: D1Database,
  orgId: string,
  mode: Mode,
): Promise<string | null> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM nfc_tag_keysets WHERE org_id = ? AND mode = ? AND programmable = 1 AND per_tag = 1
       AND page_keying = 0 AND disabled_at IS NULL LIMIT 2`,
    [orgId, mode],
  );
  return rows.length === 1 ? (rows[0]?.id ?? null) : null;
}

/** The grant of every program write: the caller's own checks first, then this call's. */
export function programGrant(
  ctx: ServiceContext,
  a: ProgramAuthority,
  checks: Check[] = [],
  tables: readonly string[] = ['nfc_tag_programs'],
  codes: Record<string, string> = {},
): Grant {
  return grant(ctx, {
    purpose: 'org_mode.nfc.tag.program',
    principal: a.principal,
    checks: [...a.checks, ...checks],
    codes: { lineage: 'TAG_PROGRAM_FAILED', stale: 'TAG_PROGRAM_FAILED', ...codes },
    tables: [...tables],
  });
}
