import {
  lockWithinPlan,
  type TagWriteComplete,
  type TagWriteDone,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { gte, lt } from '../../platform/authority-expr.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { jobRow } from './repo-tag-jobs.ts';
import { endWrite, type WriteRow } from './repo-tag-writes.ts';
import { tagByRef, tagView } from './repo-tags.ts';
import { addBind, tagSlot } from './repo-tags-write.ts';
import { tagRef } from './tag-ref.ts';
import { auditWho, type WriteAuthority, writeGrant } from './tag-write-authority.ts';
import { asRefusal, planWriteBind, type WriteBind } from './tag-write-bind.ts';
import { WRITE_PREFIX, writeRef } from './tag-write-ref.ts';
import { clearOthers } from './tag-write-seals.ts';
import { expireWrite, ownWrite, uidOf, writeGone } from './tag-writes.ts';
import { commitTag } from './tags.ts';

const mismatch = () =>
  new ConflictError('The tag does not hold the link. Write it again.', 'TAG_READBACK_MISMATCH');

/** What the grant reads: this tag's own ref and nothing the source reports about itself. */
async function verifyReadback(
  ctx: ServiceContext,
  a: WriteAuthority,
  row: WriteRow,
  req: TagWriteComplete,
): Promise<void> {
  const uid = uidOf(req.readback);
  if ((await tagRef(ctx.env, a.orgId, a.mode, uid)).ref !== row.tagRef) throw mismatch();
  if (row.tier === 'basic') {
    const want = `${WRITE_PREFIX}${await writeRef(ctx.env, row.orgId, row.mode, row.id)}`;
    const got = req.readback.ndef;
    if (got?.type !== 'U' || got.value !== want) {
      ctx.log.warn('nfc.tag_write.readback_mismatch', {
        orgId: a.orgId,
        writeId: row.id,
        code: 'TAG_READBACK_MISMATCH',
      });
      throw mismatch();
    }
  }
  if (row.tier === 'link' ? req.lockApplied !== 'none' : !lockWithinPlan(row.lock, req.lockApplied))
    throw new ConflictError('The tag was locked beyond the plan.', 'TAG_LOCK_FORBIDDEN');
}

/** A bind the tag cannot take is kept as a spare tag with the reason; a write with no pass is a spare tag. */
async function bindOrSpare(
  ctx: ServiceContext,
  a: WriteAuthority,
  row: WriteRow,
  spare: string | null,
): Promise<{ bind: WriteBind; refusal: string | null }> {
  if (!spare && row.passId && row.scope)
    try {
      return {
        bind: await planWriteBind(ctx, a, {
          tagRef: row.tagRef,
          hint: row.hint,
          passId: row.passId,
          scope: row.scope,
          typeId: row.typeId,
        }),
        refusal: null,
      };
    } catch (error) {
      return bindOrSpare(ctx, a, row, asRefusal(error));
    }
  const tag = await tagByRef(ctx.env.DB, a.orgId, a.mode, row.tagRef);
  if (tag && tag.system !== 'uid')
    throw new ConflictError('This is a Secure tag. Tap it on a scanner.', 'TAG_SECURE_NEEDS_TAP');
  const newTag = tag
    ? null
    : { ref: row.tagRef, hint: row.hint, label: null, system: 'uid' as const, typeId: null };
  return {
    bind: { tagId: tag?.id ?? ctx.ids.id(), newTag, plan: null, checks: [] },
    refusal: spare,
  };
}

/** A spare tag is unbound and not yet written in this job, at the moment of the commit (§1.3). */
const spareChecks = (row: WriteRow) =>
  tenantCheck(
    'stale',
    `NOT EXISTS (SELECT 1 FROM nfc_tags t JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL
        WHERE t.org_id = {org} AND t.mode = {mode} AND t.tag_ref = ?)
      AND NOT EXISTS (SELECT 1 FROM nfc_tag_writes w WHERE w.org_id = {org} AND w.mode = {mode}
        AND w.job_id = ? AND w.tag_ref = ? AND w.state = 'completed' AND w.id <> ?)`,
    [row.tagRef, row.jobId, row.tagRef, row.id],
  );

async function commitWrite(
  ctx: ServiceContext,
  a: WriteAuthority,
  row: WriteRow,
  req: TagWriteComplete,
  bind: WriteBind,
  refusal: string | null,
): Promise<void> {
  const now = ctx.clock.now();
  const chip = req.readback.chip ?? row.chip;
  const job = a.jobId ? await jobRow(ctx.env.DB, a.orgId, a.mode, a.jobId) : null;
  const spares = job?.kind === 'spares';
  const g = writeGrant(
    ctx,
    a,
    [
      ...bind.checks,
      ...(bind.newTag && !bind.plan ? [tagSlot()] : []),
      ...(spares ? [spareChecks(row)] : []),
    ],
    ['nfc_tag_writes', 'nfc_tags', 'tag_bindings', ...(job ? ['nfc_tag_jobs'] : [])],
    spares ? { lineage: 'TAG_HOLDER_CHANGED', stale: 'TAG_ALREADY_ASSIGNED' } : undefined,
  );
  if (bind.plan) addBind(g, ctx, bind.plan);
  else if (bind.newTag)
    g.upsert(
      'nfc_tags',
      ['id', 'tag_ref', 'system', 'type_id', 'hint', 'label', 'created_at'],
      [bind.tagId, bind.newTag.ref, 'uid', null, bind.newTag.hint, null, now],
      { doNothing: true },
    );
  g.update('nfc_tags', {
    set: { ref_hash: row.refHash, chip, written_at: now, lock: req.lockApplied },
    where: { id: bind.tagId },
  });
  endWrite(g, row.id, 'completed', now, {
    tagId: bind.tagId,
    ...(bind.plan ? { bindingId: bind.plan.bindingId } : {}),
    refusal,
    chip,
    lockApplied: req.lockApplied,
  });
  if (req.lockApplied === 'password') clearOthers(g, row, now);
  // One item of the job is done; the last one ends it (partial counts stay on a job that is aborted).
  if (job && job.kind === 'write' && refusal) {
    // The pass got no tag: the job fails with the reason and counts nothing; the tag stays a spare.
    g.update('nfc_tag_jobs', {
      set: { state: 'failed', ended_at: now, ended_by: 'device', error_code: refusal },
      where: { id: job.id, ended_at: null },
    });
  } else if (job) {
    g.update('nfc_tag_jobs', {
      inc: ['done_count'],
      where: { id: job.id, ended_at: null, done_count: lt(job.targetCount) },
    });
    g.update('nfc_tag_jobs', {
      set: { state: 'done', ended_at: now, ended_by: 'device' },
      where: { id: job.id, ended_at: null, done_count: gte(job.targetCount) },
    });
  }
  grantedAudit(
    g,
    ctx,
    {
      orgId: a.orgId,
      actorType: auditWho(a).type as 'scanner' | 'api_key' | 'user',
      actorId: auditWho(a).id,
      action: 'tag.written',
      targetType: 'tag',
      targetId: bind.tagId,
      detail: {
        tier: row.tier,
        chip,
        lock: req.lockApplied,
        ...auditWho(a).detail,
        ...(a.actor.staffId ? { staffId: a.actor.staffId } : {}),
      },
    },
    [exists('nfc_tag_writes', { id: row.id, state: 'completed' })],
  );
  await commitTag(g);
}

async function doneOf(
  ctx: ServiceContext,
  row: WriteRow,
  refusal: string | null,
): Promise<TagWriteDone> {
  const tag = row.tagId ? await tagView(ctx.env.DB, row.orgId, row.mode, row.tagId) : null;
  return {
    state: row.state,
    tier: row.tier,
    tag: tag ? { id: tag.id, hint: row.hint } : null,
    binding: tag?.binding ?? null,
    refusal: refusal as TagWriteDone['refusal'],
  };
}

/**
 * The end of a hold. The read-back must name this tag and carry this write's link (an `incomplete` read is
 * refused); only then the tag row, its ref, the binding and the audit row are made in one batch. A bind that
 * the tag cannot take, or that went stale, leaves the written tag as a spare with the reason.
 */
export async function completeWrite(
  ctx: ServiceContext,
  a: WriteAuthority,
  id: string,
  req: TagWriteComplete,
): Promise<TagWriteDone> {
  const row = await ownWrite(ctx, a, id);
  if (row.state === 'completed') return doneOf(ctx, row, row.refusal);
  if (row.state !== 'started') throw writeGone();
  if (row.expiresAt <= ctx.clock.now()) {
    await expireWrite(ctx, a, row);
    throw writeGone();
  }
  if (row.tier === 'secure')
    throw new ConflictError(
      'This is a Secure tag. Set it up by programming.',
      'TAG_SECURE_NEEDS_TAP',
    );
  await verifyReadback(ctx, a, row, req);
  let { bind, refusal } = await bindOrSpare(ctx, a, row, null);
  try {
    await commitWrite(ctx, a, row, req, bind, refusal);
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') throw writeGone();
    if (!bind.plan || !(error instanceof AppError) || error.code !== 'TAG_HOLDER_CHANGED')
      throw error;
    ({ bind, refusal } = await bindOrSpare(ctx, a, row, 'TAG_HOLDER_CHANGED'));
    await commitWrite(ctx, a, row, req, bind, refusal);
  }
  const done = await ownWrite(ctx, a, id);
  return doneOf(ctx, done, refusal);
}
