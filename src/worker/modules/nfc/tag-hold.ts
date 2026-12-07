import type { Mode } from '../../../shared/contracts/common.ts';
import {
  TAG_HOLD_MAX_WINDOW_MS,
  type TagHold,
  type TagLock,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { safeEqual } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { keyingById } from './repo-keying.ts';
import { programById } from './repo-programs.ts';
import { isLiveJob, jobExpiresAt, jobRow, tagRefOfTag } from './repo-tag-jobs.ts';
import { writeById } from './repo-tag-writes.ts';
import { tagRef } from './tag-ref.ts';

/** One refusal for every reason, so the answer says nothing about which hold exists. */
const notFound = () => new NotFoundError('Hold not found.', 'TAG_NOT_FOUND');

/** The scanner a hold is checked for. */
export interface HoldViewer {
  orgId: string;
  mode: Mode;
  scannerId: string;
}

/** A hold's stored owner, as the ownership check sees it. */
export interface HoldOwner {
  kind: 'write' | 'program';
  id: string;
  actorKey: string;
  jobId?: string;
}

const JOB_ACTOR = /^job:([^:]+):scanner:(.+)$/;

/**
 * The one ownership check: the hold's actor is this scanner, or a live job of this scanner (`job:<j>:scanner:<id>`).
 * It reads the job on every path, found or not, so a refusal costs the same whatever failed.
 */
export const holdOwnedBy = async (
  ctx: ServiceContext,
  row: HoldOwner,
  viewer: HoldViewer,
): Promise<boolean> => {
  const owner = JOB_ACTOR.exec(row.actorKey);
  const job = await jobRow(ctx.env.DB, viewer.orgId, viewer.mode, owner?.[1] ?? row.jobId ?? '');
  const own = row.actorKey === `scanner:${viewer.scannerId}`;
  const viaJob =
    !!owner &&
    owner[2] === viewer.scannerId &&
    job?.scannerId === viewer.scannerId &&
    isLiveJob(job);
  return viewer.scannerId !== '' && (own || viaJob);
};

/**
 * The server's statement of a live hold of this scanner, for the shell's native check. The tag is named by the
 * UID the shell holds (the server keeps only its HMAC), which must hash to the hold's tag. Anything else is the
 * same 404; both tables and the HMAC are always read, so the work does not depend on the answer.
 */
export async function tagHoldOf(
  ctx: ServiceContext,
  viewer: HoldViewer,
  id: string | null,
  uid: string | null,
): Promise<TagHold> {
  const { orgId, mode } = viewer;
  const now = ctx.clock.now();
  const [write, program, job, ref, keying] = await Promise.all([
    id ? writeById(ctx.env.DB, orgId, mode, id) : null,
    id ? programById(ctx.env.DB, orgId, mode, id) : null,
    jobRow(ctx.env.DB, orgId, mode, id ?? ''),
    tagRef(ctx.env, orgId, mode, uid ?? '00000000'),
    id ? keyingById(ctx.env.DB, orgId, mode, id) : null,
  ]);
  const keyJob = keying?.jobId ? await jobRow(ctx.env.DB, orgId, mode, keying.jobId) : null;
  // A `rekey` job's pre-hold: the id is the job's, served before part 1 starts the program row.
  // The read runs for every id, so its cost does not tell a rekey job from the rest.
  const tagOfJob = await tagRefOfTag(ctx.env.DB, orgId, mode, job?.tagId ?? '');
  const jobTag = job?.kind === 'rekey' && job.tagId ? tagOfJob : null;
  const row = write
    ? {
        kind: 'write' as const,
        live: write.state === 'started',
        actorKey: write.actorKey,
        tagRef: write.tagRef,
        expiresAt: write.expiresAt,
        lock: write.lock as TagLock,
        chip: write.chip,
        purpose: undefined,
      }
    : program
      ? {
          kind: 'program' as const,
          live: program.state === 'started' || program.state === 'scripted',
          actorKey: program.actorKey,
          tagRef: program.tagRef,
          expiresAt: program.expiresAt,
          lock: 'none' as TagLock,
          chip: null,
          purpose: program.purpose === 'rekey' ? ('rekey' as const) : undefined,
        }
      : job && jobTag
        ? {
            kind: 'program' as const,
            live: isLiveJob(job),
            actorKey: `job:${job.id}:scanner:${job.scannerId}`,
            tagRef: jobTag,
            expiresAt: jobExpiresAt(job),
            lock: 'none' as TagLock,
            chip: null,
            purpose: 'rekey' as const,
          }
        : keying && keyJob?.kind === 'key' && keying.challenge && keying.part2Sha256
          ? {
              kind: 'program' as const,
              live: keying.status === 'started' && isLiveJob(keyJob),
              actorKey: `job:${keyJob.id}:scanner:${keyJob.scannerId}`,
              tagRef: keying.tagRef,
              expiresAt: keying.expiresAt,
              lock: 'none' as TagLock,
              chip: null,
              purpose: 'blank' as const,
            }
          : null;
  const same = await safeEqual(ref.ref, row?.tagRef ?? '');
  const owned = await holdOwnedBy(
    ctx,
    { kind: row?.kind ?? 'write', id: id ?? '', actorKey: row?.actorKey ?? '' },
    viewer,
  );
  const ok = !!id && !!uid && !!row && row.live && owned && same && now < row.expiresAt;
  if (!ok || !row || !id || !uid) {
    ctx.log.info('nfc.tag_hold.refused', { orgId, code: 'TAG_NOT_FOUND' });
    throw notFound();
  }
  ctx.log.info('nfc.tag_hold.served', { orgId, intent: row.kind });
  return {
    id,
    intent: row.kind,
    uid,
    ...(row.chip && /^[\x20-\x7E]{1,40}$/.test(row.chip) ? { chip: row.chip } : {}),
    lock: row.lock,
    expiresAt: Math.min(row.expiresAt, now + TAG_HOLD_MAX_WINDOW_MS),
    state: 'started',
    ...(row.purpose ? { purpose: row.purpose } : {}),
    ...(row.purpose === 'blank' && keying?.challenge && keying.part2Sha256
      ? { challenge: keying.challenge, part2Sha256: keying.part2Sha256 }
      : {}),
  };
}
