import type { z } from 'zod';
import type {
  ScanTagJobStart,
  ScanTagJobStartResponse,
  TagJobProgramStart,
} from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import type { TagProgramStartedSchema } from '../../../shared/contracts/nfc-tag-programs.ts';
import { ConflictError } from '../../platform/errors.ts';
import { safeEqual } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { genuineUid, startProgram } from './program.ts';
import { startRecordWrite } from './record-write.ts';
import { byStep } from './repo-record-reservations.ts';
import { tagRefOfTag } from './repo-tag-jobs.ts';
import { recogniseTag } from './systems/registry.ts';
import { isLive, jobGuarded, ownJob, settle } from './tag-job-device.ts';
import { linkJobTag } from './tag-job-link.ts';
import { jobTagAuthority } from './tag-jobs-authority.ts';
import { startKeyJob } from './tag-key-start.ts';
import { tagRef } from './tag-ref.ts';
import { startWrite } from './tag-writes.ts';

const ended = () => new ConflictError('This job has ended.', 'TAG_JOB_ENDED');
const wrongKind = (message: string) => new ConflictError(message, 'TAG_JOB_MISMATCH');

/** The device's live job by id, or the same 404 for any other: not its own, another org's or mode's. */
async function liveJob(ctx: ServiceContext, actor: ScanActor, id: string) {
  const job = await settle(ctx, actor, await ownJob(ctx, actor, id));
  if (!isLive(job)) throw ended();
  return job;
}

/**
 * `POST /scan/tag-jobs/{id}/tags`: the device presents one tag for its job. The target, binding, lock and count
 * come from the job row (D4); the device sends only the read.
 */
export function startJobTag(
  ctx: ServiceContext,
  actor: ScanActor,
  jobId: string,
  req: ScanTagJobStart,
): Promise<ScanTagJobStartResponse> {
  return jobGuarded(ctx, actor, async () => {
    const job = await liveJob(ctx, actor, jobId);
    if (req.read.incomplete || req.read.uidRandom || req.read.record?.state === 'malformed')
      throw wrongKind('Present a complete tag read.');
    // `spares` and `key` have their own steps; until they land, the start says so and changes nothing.
    if (req.compact && job.kind !== 'write') throw wrongKind('Use a Test carrier job.');
    if (job.kind === 'spares') {
      if (recogniseTag(req.read, ctx.env)?.system === 'sun')
        throw wrongKind('This job takes blank tags, not a TrueTag.');
      const a = await jobTagAuthority(ctx, actor, job, { live: true });
      return startWrite(
        ctx,
        a,
        {
          tag: req.read,
          idem: req.idem,
          lock: job.lock,
          bind: { passId: '', scope: 'pass' },
        },
        true,
      );
    }
    if (job.kind !== 'write') throw wrongKind('This job does not take tags here yet.');
    if (!job.passId || !job.binding) throw wrongKind('This job has no pass to write.');
    const a = await jobTagAuthority(ctx, actor, job, { live: true });
    if (req.compact) return startRecordWrite(ctx, a, job, req);
    if (job.mode === 'test' && (await byStep(ctx.env.DB, job.orgId, job.id, 1)))
      throw wrongKind('Confirm the Test carrier write.');
    // A Secure tag read in a write job is a prepared spare (D10): bind it, no keying.
    if (recogniseTag(req.read, ctx.env)?.system === 'sun')
      return linkJobTag(
        ctx,
        actor,
        a,
        { ...job, passId: job.passId, binding: job.binding },
        req.read,
      );
    return startWrite(ctx, a, {
      tag: req.read,
      idem: req.idem,
      lock: job.lock,
      bind: { passId: job.passId, scope: job.binding },
    });
  });
}

/** `POST /scan/tag-programs` with a `jobId`: a `rekey` job's tag, and no other, starts its program. */
export function startRekeyJob(
  ctx: ServiceContext,
  actor: ScanActor,
  req: TagJobProgramStart,
): Promise<z.infer<typeof TagProgramStartedSchema>> {
  return jobGuarded(ctx, actor, async () => {
    const job = await liveJob(ctx, actor, req.jobId);
    if (job.kind === 'key') return startKeyJob(ctx, actor, job, req);
    if (job.kind !== 'rekey' || !job.tagId) throw wrongKind('This job does not rekey a tag.');
    const a = await jobTagAuthority(ctx, actor, job, { live: true, transport: req.transport });
    const { ref } = await tagRef(ctx.env, a.orgId, a.mode, genuineUid(req));
    const own = await tagRefOfTag(ctx.env.DB, a.orgId, a.mode, job.tagId);
    if (!own || !(await safeEqual(ref, own))) throw wrongKind("This is not the job's tag.");
    return startProgram(ctx, a, {
      uid: req.uid,
      version: req.version,
      sig: req.sig,
      auth1: req.auth1,
      idem: req.idem,
      purpose: 'rekey',
      ...(req.transport ? { transport: req.transport } : {}),
    });
  });
}
