import type { TagWriteStarted } from '../../../shared/contracts/nfc-tag-writes.ts';
import type { Grant } from '../../platform/authority.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { inList, isNotNull, ne } from '../../platform/authority-expr.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { AppError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import {
  boundPassOf,
  endWrite,
  foreignOpenedRefs,
  recordedLock,
  sealedWrites,
  type WriteRow,
} from './repo-tag-writes.ts';
import { auditWho, type WriteAuthority, writeGrant } from './tag-write-authority.ts';
import { openTagPassword } from './tag-write-seal.ts';

/**
 * A seal stays while its password may be on the tag, which is from the moment an attempt reached `start`
 * (aborted and expired ones too: the source may have written the PWD before it failed). Per tag the seals kept
 * are the latest completed password write's and those of the attempts started after it, at most this many.
 * A completion that left no password lock (the tag recorded `none` or `permanent`) may still carry a password the
 * source wrote, so it counts as an attempt, not as the write that supersedes the older seals.
 */
export const MAX_ATTEMPT_SEALS = 3;
/** The most passwords one start hands back: the completed write's and the attempts'. */
const MAX_OFFERED = 1 + MAX_ATTEMPT_SEALS;
const CHUNK = 20;

type Offered = NonNullable<TagWriteStarted['previousPasswords']>;

/** Sealed rows, newest first, as the last completed write and the attempts newer than it. */
export function splitSeals(rows: WriteRow[]): { last: WriteRow | null; attempts: WriteRow[] } {
  const i = rows.findIndex((r) => r.state === 'completed' && r.lockApplied === 'password');
  return i < 0
    ? { last: null, attempts: rows }
    : { last: rows[i] ?? null, attempts: rows.slice(0, i) };
}

/** What a new password attempt makes obsolete: the attempts beyond the cap, counting the new one. */
export function sealsToClear(rows: WriteRow[]): string[] {
  return splitSeals(rows)
    .attempts.slice(MAX_ATTEMPT_SEALS - 1)
    .map((r) => r.id);
}

/** Nulls the seals of closed rows. A row still `started` is never touched. */
export function clearSeals(g: Grant, ids: string[], now: number): void {
  for (let i = 0; i < ids.length; i += CHUNK)
    g.update('nfc_tag_writes', {
      set: { kek_version: null, iv: null, wrapped_dek: null, ciphertext: null, updated_at: now },
      where: {
        id: inList(ids.slice(i, i + CHUNK)),
        state: ne('started'),
        kek_version: isNotNull(),
      },
    });
}

/** A completed password write supersedes every older seal of its tag. Add it after `endWrite`. */
export function clearOthers(g: Grant, row: WriteRow, now: number): void {
  if (row.lock !== 'password') return;
  g.update('nfc_tag_writes', {
    set: { kek_version: null, iv: null, wrapped_dek: null, ciphertext: null, updated_at: now },
    where: {
      tag_ref: row.tagRef,
      kek_version: isNotNull(),
      state: ne('started'),
      id: ne(row.id),
    },
    when: [exists('nfc_tag_writes', { id: row.id, state: 'completed' })],
  });
}

/**
 * The passwords an earlier attempt may have set on this tag, for a hold that is about to rewrite it (§4.1). The
 * job and its creator decide, never the staff on the device: the seals this job made are always served (the
 * retry after a lift); others only when the creator may (a person with `scanning:manage`, `org:manage` or
 * admin), the tag is unbound or bound to the job's target pass, and the job's cap of tags is not used up. The
 * last completed password write's counts while the tag records a password lock, or an attempt was kept after
 * it. The audit row carries the count and no value.
 */
export async function previousPasswords(
  ctx: ServiceContext,
  a: WriteAuthority,
  hold: WriteRow,
): Promise<Offered | undefined> {
  if (!a.mayOpenPasswords) return undefined;
  const sealed = (await sealedWrites(ctx.env.DB, hold.orgId, hold.mode, hold.tagRef)).filter(
    (r) => r.id !== hold.id,
  );
  const isOwn = (r: WriteRow) => a.jobId !== undefined && r.jobId === a.jobId;
  const foreignAny = sealed.some((r) => !isOwn(r));
  let foreign = false;
  if (foreignAny && a.passwords?.foreign && a.jobId) {
    const bound = await boundPassOf(ctx.env.DB, hold.orgId, hold.mode, hold.tagRef);
    if (bound === null || (a.passwords.passId !== null && bound === a.passwords.passId)) {
      const opened = await foreignOpenedRefs(ctx.env.DB, hold.orgId, hold.mode, a.jobId);
      if (!opened.includes(hold.tagRef) && opened.length >= a.passwords.cap)
        await locked(ctx, a, hold);
      foreign = true;
    }
  }
  const { last, attempts } = splitSeals(sealed.filter((r) => foreign || isOwn(r)));
  const offerable = (all: WriteRow[]) => {
    const parts = splitSeals(all);
    return parts.last || parts.attempts.length > 0;
  };
  // N2: seals this job may not open, and none it may, answer locked at start (§4.1).
  if (a.jobId && !foreign && foreignAny && !offerable(sealed.filter(isOwn)) && offerable(sealed))
    await locked(ctx, a, hold);
  const keepLast =
    last &&
    (attempts.some((r) => r.state === 'completed') ||
      (await recordedLock(ctx.env.DB, hold.orgId, hold.mode, hold.tagRef)) === 'password');
  const rows = [...(keepLast && last ? [last] : []), ...attempts].slice(0, MAX_OFFERED);
  if (rows.length === 0) return undefined;
  const ring = await loadKekRing(ctx.env);
  const out: Offered = [];
  for (const r of rows)
    if (r.password)
      out.push(await openTagPassword(ring, { id: r.id, orgId: r.orgId, mode: r.mode }, r.password));
  const retained = rows.some((r) => !isOwn(r));
  const cap = a.passwords?.cap ?? 0;
  const g = writeGrant(
    ctx,
    a,
    retained && a.jobId ? [capCheck(a.jobId, hold.tagRef, cap)] : [],
    ['nfc_tag_writes'],
    { ...LOCKED_CODES },
  );
  grantedAudit(
    g,
    ctx,
    {
      orgId: a.orgId,
      actorType: auditWho(a).type as 'scanner' | 'api_key' | 'user',
      actorId: auditWho(a).id,
      action: 'tag.password.opened',
      targetType: 'tag_write',
      targetId: hold.id,
      detail: {
        count: out.length,
        source: retained ? 'retained' : 'own',
        tagRef: hold.tagRef,
        ...auditWho(a).detail,
        ...(a.actor.staffId ? { staffId: a.actor.staffId } : {}),
      },
    },
    [exists('nfc_tag_writes', { id: hold.id, state: 'started' })],
  );
  try {
    await g.commit();
  } catch (error) {
    // Two starts raced past the cap together: the grant let one through.
    if (error instanceof AppError && error.code === 'TAG_PASSWORD_LOCKED')
      await locked(ctx, a, hold);
    throw error;
  }
  return out;
}

const LOCKED_CODES = {
  lineage: 'TAG_HOLDER_CHANGED',
  stale: 'TAG_HOLDER_CHANGED',
  retention: 'TAG_PASSWORD_LOCKED',
} as const;

/** The §4.1 cap, inside the grant that writes the audit row, so parallel starts cannot both pass it. */
const capCheck = (jobId: string, ref: string, cap: number) =>
  tenantCheck(
    'retention',
    `(SELECT COUNT(DISTINCT w.tag_ref) FROM nfc_tag_writes w
      WHERE w.org_id = {org} AND w.mode = {mode} AND w.job_id = ? AND w.tag_ref <> ?
        AND EXISTS (SELECT 1 FROM audit_log al WHERE al.org_id = {org} AND al.target_id = w.id
          AND al.action = 'tag.password.opened' AND json_extract(al.detail, '$.source') = 'retained')) < ?`,
    [jobId, ref, cap],
  );

/** Lets go of the hold and refuses the start. */
async function locked(ctx: ServiceContext, a: WriteAuthority, hold: WriteRow): Promise<never> {
  const g = writeGrant(ctx, a);
  endWrite(g, hold.id, 'aborted', ctx.clock.now());
  await g.commit();
  throw new ConflictError('This tag is locked. Ask a manager to write it.', 'TAG_PASSWORD_LOCKED');
}
