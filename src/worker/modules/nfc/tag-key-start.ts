import type { TagJobProgramStart } from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import { ConflictError } from '../../platform/errors.ts';
import { safeEqual } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { genuineUid, startProgram } from './program.ts';
import { keyingById } from './repo-keying.ts';
import type { JobRow } from './repo-tag-jobs.ts';
import { jobTagAuthority } from './tag-jobs-authority.ts';
import { tagRef } from './tag-ref.ts';

const mismatch = (message: string) => new ConflictError(message, 'TAG_JOB_MISMATCH');

/**
 * `POST /scan/tag-programs` for a `key` job: the keying row from `/keyings` names the tag and the transport, and
 * the program starts on that row's blank tag. The job's keyset is the only one it may use.
 */
export async function startKeyJob(
  ctx: ServiceContext,
  actor: ScanActor,
  job: JobRow,
  req: TagJobProgramStart,
) {
  if (!req.keyingId || !job.keysetId) throw mismatch('Start this from a keying.');
  const keying = await keyingById(ctx.env.DB, actor.orgId, actor.mode, req.keyingId);
  if (
    !keying ||
    keying.status !== 'started' ||
    keying.jobId !== job.id ||
    keying.scannerId !== job.scannerId ||
    keying.keysetId !== job.keysetId ||
    keying.expiresAt < ctx.clock.now() ||
    !keying.transport ||
    req.transport !== keying.transport
  )
    throw mismatch('This keying has ended. Present the tag again.');
  const a = await jobTagAuthority(ctx, actor, job, { live: true, transport: keying.transport });
  const { ref } = await tagRef(ctx.env, a.orgId, a.mode, genuineUid(req));
  if (!(await safeEqual(ref, keying.tagRef))) throw mismatch("This is not the keying's tag.");
  a.keying = { id: keying.id, transport: keying.transport, programId: keying.programId };
  return startProgram(ctx, a, {
    uid: req.uid,
    version: req.version,
    sig: req.sig,
    auth1: req.auth1,
    idem: req.idem,
    purpose: 'blank',
    keysetId: job.keysetId,
    transport: req.transport,
  });
}
