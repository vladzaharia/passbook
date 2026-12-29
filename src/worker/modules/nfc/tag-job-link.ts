import type { z } from 'zod';
import type { ScanTagJobLinkedSchema } from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import { exists } from '../../platform/authority-cond.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { managedTag } from '../carriers/repo.ts';
import type { ScanActor } from '../scan/guard.ts';
import { bumpTagCap } from '../scan/repo-tags-bind.ts';
import { assertReadMatches, identifyRead, sunUsedMeanwhile, sunWhoOf } from '../scan/tags-sun.ts';
import { tagsRefusal } from './policy.ts';
import type { JobRow } from './repo-tag-jobs.ts';
import { addJobItemDone } from './repo-tag-jobs-write.ts';
import { oneHoldCheck } from './repo-tag-write-cap.ts';
import { tagByRef } from './repo-tags.ts';
import { addBind, ENROLL_TABLES } from './repo-tags-write.ts';
import type { JobTagAuthority } from './tag-jobs-authority.ts';
import { auditWho, writeGrant } from './tag-write-authority.ts';
import { planWriteBind } from './tag-write-bind.ts';
import { triggerRefusal } from './tags.ts';

/**
 * D10: a `write` job meets a prepared Secure spare (keyed, unbound). The device's SUN read proves the tag;
 * the bind is the job's own (its pass, scope and creator), and the item is done. No keying happens here.
 */
export async function linkJobTag(
  ctx: ServiceContext,
  actor: ScanActor,
  a: JobTagAuthority,
  job: JobRow & { passId: string; binding: 'pass' | 'user' },
  read: TagRead,
): Promise<z.infer<typeof ScanTagJobLinkedSchema>> {
  const off = await tagsRefusal(ctx, a.orgId);
  if (off) throw off;
  // The enrollment bind cap, so a job is no way around it for guessing SUN reads.
  await bumpTagCap(ctx.env.DB, 'bind', actor.scanner?.id ?? actor.actorKey, ctx.clock.now());
  const identity = await identifyRead(ctx, sunWhoOf(actor), read, actor);
  const tag = await tagByRef(ctx.env.DB, a.orgId, a.mode, identity.ref);
  await assertReadMatches(ctx, actor, identity, tag);
  if (tag?.system !== 'sun') throw new NotFoundError('Tag not found.', 'TAG_NOT_FOUND');
  if (!identity.sun?.uidFixed || (await managedTag(ctx.env.DB, a.orgId, a.mode, tag.id)))
    throw new ConflictError('Use a prepared spare.', 'TAG_JOB_MISMATCH');
  const bind = await planWriteBind(ctx, a, {
    tagRef: identity.ref,
    hint: identity.hint,
    passId: job.passId,
    scope: job.binding,
    typeId: null,
    sun: identity.sun,
  });
  const plan = bind.plan;
  if (!plan) throw new ConflictError('This tag is already assigned.', 'TAG_ALREADY_ASSIGNED');
  const now = ctx.clock.now();
  const who = auditWho(a);
  const g = writeGrant(
    ctx,
    a,
    [...bind.checks, oneHoldCheck(job.id, now)],
    [...ENROLL_TABLES, 'nfc_tag_jobs'],
    {
      lineage: 'TAG_HOLDER_CHANGED',
      stale: 'TAG_JOB_ENDED',
      release: 'TAG_WRITE_BUSY',
    },
  );
  const insert = addBind(g, ctx, { ...plan, audited: true });
  addJobItemDone(g, job, now);
  grantedAudit(
    g,
    ctx,
    {
      orgId: a.orgId,
      actorType: who.type as 'scanner' | 'api_key' | 'user',
      actorId: who.id,
      action: 'tag.bind',
      targetType: 'tag',
      targetId: plan.tagId,
      detail: {
        bindingId: plan.bindingId,
        passId: plan.passId,
        scope: plan.scope,
        linked: true,
        ...who.detail,
        ...(a.actor.staffId ? { staffId: a.actor.staffId } : {}),
      },
    },
    [exists('tag_bindings', { id: plan.bindingId })],
  );
  try {
    const results = await g.commit();
    if ((results[g.indexOf(insert)]?.results?.length ?? 0) !== 1)
      throw new ConflictError('This tag is already assigned.', 'TAG_ALREADY_ASSIGNED');
  } catch (error) {
    await sunUsedMeanwhile(ctx, actor, identity, error);
    const refusal = triggerRefusal(error);
    if (refusal) throw refusal;
    if (classifyD1Error(error)?.kind === 'unique')
      throw new ConflictError('This tag is already assigned.', 'TAG_ALREADY_ASSIGNED');
    throw error;
  }
  ctx.log.info('nfc.job.linked', { orgId: a.orgId, jobId: job.id, tagId: plan.tagId });
  return {
    linked: true,
    tier: 'secure',
    hint: identity.hint,
    scope: plan.scope,
    bindingId: plan.bindingId,
  };
}
