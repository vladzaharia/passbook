import { TAG_JOB_STARTS_PER_TAG } from '../../../shared/contracts/nfc-tag-jobs-core.ts';
import type {
  TagJobKeying,
  TagJobKeyingStart,
} from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { genuineUid } from './program.ts';
import { HOLD_TTL_MS, programError } from './program-recover.ts';
import { insertKeying, keyingCountOf, openKeyingOf } from './repo-keying.ts';
import { pageKeysetOf } from './repo-keying-pages.ts';
import { programGrant } from './repo-programs.ts';
import { changed } from './repo-programs-write.ts';
import { tagByRef } from './repo-tags.ts';
import { isLive, jobGuarded, ownJob, settle } from './tag-job-device.ts';
import { jobTagAuthority } from './tag-jobs-authority.ts';
import { keysetUsable } from './tag-keying-create.ts';
import { tagRef } from './tag-ref.ts';

/**
 * `POST /scan/tag-jobs/{id}/keyings`: a `key` job's first step. The tag's own answers prove a genuine NTAG 424 the
 * org does not have; the row it writes carries the cap, the retries and the window of the program that follows.
 */
export function startKeying(
  ctx: ServiceContext,
  actor: ScanActor,
  jobId: string,
  req: TagJobKeyingStart,
): Promise<TagJobKeying> {
  return jobGuarded(ctx, actor, async () => {
    const job = await settle(ctx, actor, await ownJob(ctx, actor, jobId));
    if (!isLive(job)) throw new ConflictError('This job has ended.', 'TAG_JOB_ENDED');
    if (job.kind !== 'key' || !job.keysetId)
      throw new ConflictError('This job does not key tags.', 'TAG_JOB_MISMATCH');
    const a = await jobTagAuthority(ctx, actor, job, { live: true, transport: req.transport });
    const db = ctx.env.DB;
    const keyset = await pageKeysetOf(db, a.orgId, a.mode, job.keysetId);
    if (!keyset || !keysetUsable(keyset)) throw programError('KEYSET_NOT_PROGRAMMABLE');
    const uid = genuineUid(req);
    const { ref, hint } = await tagRef(ctx.env, a.orgId, a.mode, uid);
    if (await tagByRef(db, a.orgId, a.mode, ref)) throw programError('TAG_KNOWN');
    const now = ctx.clock.now();
    const open = await openKeyingOf(db, a.orgId, a.mode, job.id, ref, now);
    if (open) return { holdId: open.id, expiresAt: open.expiresAt };
    if ((await keyingCountOf(db, a.orgId, a.mode, job.id, ref)) >= TAG_JOB_STARTS_PER_TAG)
      throw new ConflictError('Try a different tag.', 'TAG_JOB_TAG_RETRIES');
    const id = ctx.ids.id();
    const expiresAt = now + HOLD_TTL_MS;
    const g = programGrant(ctx, a, [], ['nfc_tag_keying']);
    const insert = insertKeying(g, {
      id,
      tagRef: ref,
      hint,
      scannerId: a.scannerId ?? actor.scanner?.id ?? '',
      transport: req.transport,
      jobId: job.id,
      creatorId: job.createdById,
      keysetId: job.keysetId,
      now,
      expiresAt,
    });
    const results = await g.commit();
    if (!changed(results, g, insert)) {
      if ((await keyingCountOf(db, a.orgId, a.mode, job.id, ref)) >= TAG_JOB_STARTS_PER_TAG)
        throw new ConflictError('Try a different tag.', 'TAG_JOB_TAG_RETRIES');
      throw new ConflictError(
        'This device has keyed enough tags for today.',
        'TAG_KEY_CAP_REACHED',
      );
    }
    return { holdId: id, expiresAt };
  });
}
