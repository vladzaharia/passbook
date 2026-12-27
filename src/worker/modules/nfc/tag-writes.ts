import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import type {
  TagLock,
  TagWriteAbort,
  TagWriteDone,
  TagWriteStart,
  TagWriteStarted,
  TagWriteTier,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tagsRefusal } from './policy.ts';
import { uncommissioned } from './repo-record-reservations.ts';
import { activeBinding } from './repo-tag-bindings.ts';
import { oneHoldCheck } from './repo-tag-write-cap.ts';
import {
  endWrite,
  insertWrite,
  jobWroteRef,
  type NewWrite,
  openWrite,
  sealedWrites,
  type WriteRow,
  writeById,
  writeByIdem,
} from './repo-tag-writes.ts';
import { tagByRef } from './repo-tags.ts';
import { limitedKeyRefusal } from './route-access.ts';
import { recogniseTag } from './systems/registry.ts';
import { sunTapOf } from './systems/sun.ts';
import { readableUid, tagRef } from './tag-ref.ts';
import { type WriteAuthority, writeGrant } from './tag-write-authority.ts';
import { planWriteBind } from './tag-write-bind.ts';
import { assertLinkMatches } from './tag-write-match.ts';
import { refHash, WRITE_PREFIX, writeRef } from './tag-write-ref.ts';
import { newTagPassword, openTagPassword, sealTagPassword } from './tag-write-seal.ts';
import { clearSeals, previousPasswords, sealsToClear } from './tag-write-seals.ts';

/*
 * Trust boundary: the tier, the lock applied and the chip come from the source's read and read-back. The
 * server checks what it can (the link, the tag's ref, the lock within the plan), but a client can lie about
 * the rest. For a Secure chip the real control is the shell's refusal to write it (NX0g); `nfc_tags.lock` and
 * `chip` are advisory records, never a gate.
 */

/** How long a source holds a tag to write it. */
export const WRITE_HOLD_MS = 120_000;
/** `U` record: type 1 + length 1 + status 1 + header 2, and the URL after `https://`. */
const NDEF_OVERHEAD = 5;
const NTAG21X = /NTAG\s?21\d/i;

export const actorKeyOf = (a: WriteAuthority): string =>
  a.jobId ? `job:${a.jobId}:scanner:${a.actor.id}` : `${a.actor.type}:${a.actor.id}`;

/**
 * What the server does with a read: NTAG 424 is Secure and is set up by programming; MIFARE Classic is bound
 * by ID only; Types 2, 4 and 5 take the link. A tag that cannot take it is refused with the reason.
 */
export function tierOf(ctx: ServiceContext, read: TagRead): TagWriteTier {
  if (recogniseTag(read, ctx.env)?.system === 'sun') {
    if (!sunTapOf(read, ctx.env))
      throw new ValidationError('The tag read was cut short. Tap it again.', [], 'TAG_UNREADABLE');
    return 'secure';
  }
  if (read.chip && /424/.test(read.chip)) return 'secure';
  if (read.type === 'classic') return 'link';
  if (read.type !== 'type2' && read.type !== 'type4' && read.type !== 'type5')
    throw new ConflictError('This tag cannot take a link.', 'TAG_UNSUPPORTED');
  if (read.ndefWritable === false || read.locked === true)
    throw new ConflictError('This tag is read-only.', 'TAG_READ_ONLY');
  const need = NDEF_OVERHEAD + WRITE_PREFIX.length + 22 - 'https://'.length;
  if (read.capacity !== undefined && read.capacity < need)
    throw new ConflictError('This tag is too small for the link.', 'TAG_TOO_SMALL');
  return 'basic';
}

/** The lock the write plans. A password is for NTAG21x; a lock for good is for a Manager or an admin. */
export function lockOf(
  a: WriteAuthority,
  tier: TagWriteTier,
  want: TagLock,
  read: TagRead,
): TagLock {
  if (tier !== 'basic' || want === 'none') return 'none';
  if (want === 'permanent' && !a.mayLockForever)
    throw new ForbiddenError('A manager sets a lock for good.', 'TAG_LOCK_FORBIDDEN');
  if (want === 'password' && !(read.type === 'type2' && read.chip && NTAG21X.test(read.chip)))
    throw new ForbiddenError('This tag cannot take a password.', 'TAG_LOCK_FORBIDDEN');
  return want;
}

/** The one UID of a read, or the reason there is none. */
export function uidOf(read: TagRead): string {
  if (read.incomplete === true)
    throw new ValidationError('The tag read was cut short. Tap it again.', [], 'TAG_UNREADABLE');
  const uid = readableUid(read);
  if (uid) return uid;
  if (read.uidRandom || read.uid)
    throw new ValidationError('This tag changes its ID. Try another tag.', [], 'TAG_UID_RANDOM');
  throw new ValidationError("Can't read this tag. Try another tag.", [], 'TAG_UNREADABLE');
}

export const writeGone = () =>
  new ConflictError('The write timed out. Start again.', 'TAG_WRITE_EXPIRED');
export const writeBusy = () =>
  new ConflictError('Another device is writing this tag.', 'TAG_WRITE_BUSY');
export const writeNotFound = () => new NotFoundError('Write not found.', 'TAG_NOT_FOUND');

/** The write of this caller; another caller's, and another tenant's, read as no write. */
export async function ownWrite(
  ctx: ServiceContext,
  a: WriteAuthority,
  id: string,
): Promise<WriteRow> {
  const row = await writeById(ctx.env.DB, a.orgId, a.mode, id);
  if (!row || row.actorKey !== actorKeyOf(a)) throw writeNotFound();
  return row;
}

/** Marks an open hold past its time as expired. */
export async function expireWrite(
  ctx: ServiceContext,
  a: WriteAuthority,
  row: WriteRow,
): Promise<void> {
  const g = writeGrant(ctx, a);
  endWrite(g, row.id, 'expired', ctx.clock.now());
  await g.commit();
}

/** What the source writes: the link and, for a password lock, the PWD and PACK it opens once. */
async function startedOf(ctx: ServiceContext, row: WriteRow): Promise<TagWriteStarted> {
  const basic = row.tier === 'basic';
  const ref = basic ? await writeRef(ctx.env, row.orgId, row.mode, row.id) : null;
  const password =
    row.password && row.lock === 'password'
      ? await openTagPassword(
          await loadKekRing(ctx.env),
          { id: row.id, orgId: row.orgId, mode: row.mode },
          row.password,
        )
      : null;
  return {
    id: row.id,
    tier: row.tier,
    expiresAt: row.expiresAt,
    payload: ref ? { type: 'U', value: `${WRITE_PREFIX}${ref}` } : null,
    record: null,
    lock: row.lock,
    password,
  };
}

/** `startedOf`, and for a Desk, a Manager or an admin the passwords an earlier attempt may have set. */
export async function startedWith(
  ctx: ServiceContext,
  a: WriteAuthority,
  row: WriteRow,
): Promise<TagWriteStarted> {
  const started = await startedOf(ctx, row);
  const previous = await previousPasswords(ctx, a, row);
  return previous ? { ...started, previousPasswords: previous } : started;
}

type PlannedBind = Parameters<typeof planWriteBind>[2];

/** A spare is for a tag nobody holds: a bound tag is refused (§1.3). */
async function assertUnbound(ctx: ServiceContext, a: WriteAuthority, ref: string): Promise<void> {
  const tag = await tagByRef(ctx.env.DB, a.orgId, a.mode, ref);
  if (tag && tag.system !== 'uid')
    throw new ConflictError('This is a TrueTag. Tap it on a scanner.', 'TAG_SECURE_NEEDS_TAP');
  const again = a.jobId && (await jobWroteRef(ctx.env.DB, a.orgId, a.mode, a.jobId, ref));
  if (again || (tag && (await activeBinding(ctx.env.DB, tag.id))))
    throw new ConflictError('This tag is already assigned.', 'TAG_ALREADY_ASSIGNED');
}

/**
 * Takes the tag for one writer. The bind is planned now so a tag that cannot be assigned is refused before
 * anything is written. A replay by the same writer answers the same; a second writer is refused while the
 * hold lives.
 */
export async function startWrite(
  ctx: ServiceContext,
  a: WriteAuthority,
  req: TagWriteStart,
  spare = false,
): Promise<TagWriteStarted> {
  const off = await tagsRefusal(ctx, a.orgId);
  if (off) throw off;
  const uid = uidOf(req.tag);
  if (req.tag.record && req.tag.record.state !== 'absent')
    throw new ConflictError('Use the issuer job for a signed carrier.', 'TAG_ALREADY_ASSIGNED');
  const now = ctx.clock.now();
  const bind = spare
    ? { passId: null, scope: null }
    : { passId: req.bind.passId as string | null, scope: req.bind.scope as 'pass' | 'user' | null };
  if (a.limited && bind.scope === 'user') throw limitedKeyRefusal();
  const { ref, hint } = await tagRef(ctx.env, a.orgId, a.mode, uid);
  const tier = tierOf(ctx, req.tag);
  await assertLinkMatches(ctx, a, uid, req.tag.ndef?.value);
  const plan = {
    tagRef: ref,
    hint,
    passId: bind.passId,
    scope: bind.scope,
    typeId: req.typeId ?? null,
  };
  const seen = await writeByIdem(ctx.env.DB, a.orgId, a.mode, actorKeyOf(a), req.idem);
  if (seen) {
    // A replay is a start again: the same checks, the same tag and pass, and only then the same hold.
    if (
      seen.tier !== tier ||
      seen.tagRef !== ref ||
      seen.passId !== bind.passId ||
      seen.scope !== bind.scope
    )
      throw new ConflictError(
        'This start key was used for another tag. Start again with a new one.',
        'TAG_WRITE_BUSY',
      );
    if (seen.state !== 'started' || seen.expiresAt <= now) throw writeGone();
    lockOf(a, seen.tier, seen.lock, req.tag);
    if (!spare) await planWriteBind(ctx, a, plan as PlannedBind);
    // The grant checks, before the hold's own password or any earlier one is read out.
    await writeGrant(ctx, a, [uncommissioned(ref)]).commit();
    // A replay hands back the hold and its own PWD, never candidates (§4.1).
    return startedOf(ctx, seen);
  }
  const lock = lockOf(a, tier, req.lock, req.tag);
  if (spare) await assertUnbound(ctx, a, ref);
  else await planWriteBind(ctx, a, plan as PlannedBind);
  const open = await openWrite(ctx.env.DB, a.orgId, a.mode, ref);
  if (open) {
    if (open.expiresAt > now) throw writeBusy();
    await expireWrite(ctx, a, open);
  }
  const id = ctx.ids.id();
  const password =
    lock === 'password'
      ? await sealTagPassword(
          await loadKekRing(ctx.env),
          { id, orgId: a.orgId, mode: a.mode },
          newTagPassword(),
        )
      : null;
  const w: NewWrite = {
    id,
    tier,
    lock,
    actorType: a.actor.type,
    actorKey: actorKeyOf(a),
    scannerId: a.scannerId,
    staffId: a.actor.staffId,
    tagRef: ref,
    hint,
    refHash:
      tier === 'basic'
        ? await refHash(ctx.env, a.orgId, a.mode, await writeRef(ctx.env, a.orgId, a.mode, id))
        : null,
    chip: req.tag.chip ?? null,
    passId: bind.passId,
    scope: bind.scope,
    typeId: req.typeId ?? null,
    idem: req.idem,
    jobId: a.jobId ?? null,
    password,
    now,
    expiresAt: now + WRITE_HOLD_MS,
  };
  const g = writeGrant(
    ctx,
    a,
    [uncommissioned(ref), ...(!spare && a.jobId ? [oneHoldCheck(a.jobId, now)] : [])],
    ['nfc_tag_writes'],
    {
      lineage: 'TAG_HOLDER_CHANGED',
      stale: a.jobId ? 'TAG_JOB_ENDED' : 'TAG_WRITE_BUSY',
      release: 'TAG_WRITE_BUSY',
    },
  );
  insertWrite(g, w);
  if (password)
    clearSeals(g, sealsToClear(await sealedWrites(ctx.env.DB, a.orgId, a.mode, ref)), now);
  try {
    await g.commit();
  } catch (error) {
    // A second writer took the tag, or this writer's own retry arrived together with its first.
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    const again = await writeByIdem(ctx.env.DB, a.orgId, a.mode, actorKeyOf(a), req.idem);
    if (again?.state === 'started') return startedWith(ctx, a, again);
    throw writeBusy();
  }
  const row = await writeById(ctx.env.DB, a.orgId, a.mode, id);
  if (!row) throw writeBusy();
  return startedWith(ctx, a, row);
}

/** Lets go of the hold. Another device may take the tag at once; an expired hold answers as expired. */
export async function abortWrite(
  ctx: ServiceContext,
  a: WriteAuthority,
  id: string,
  req: TagWriteAbort,
): Promise<TagWriteDone> {
  const row = await ownWrite(ctx, a, id);
  let state = row.state;
  if (state === 'started') {
    const to = row.expiresAt > ctx.clock.now() ? 'aborted' : 'expired';
    const g = writeGrant(ctx, a);
    endWrite(g, row.id, to, ctx.clock.now());
    await g.commit();
    state = to;
    ctx.log.info('nfc.tag_write.aborted', {
      orgId: a.orgId,
      reason: req.reason,
      code: req.code ?? null,
    });
  }
  return { state, tier: row.tier, tag: null, binding: null, refusal: null };
}
