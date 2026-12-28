import type { RecordSigner } from '../../../shared/contracts/record-custody.ts';
import type {
  RecordIssueRequest,
  RecordIssueResult,
} from '../../../shared/contracts/record-issue.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { changed, requireAdministrator } from '../credential-offline/record-keys.ts';
import type { Administrator } from '../credential-offline/repo-record-trust.ts';
import { tagsRefusal } from './policy.ts';
import { issueRecord } from './record-issuer.ts';
import { creatorLost } from './repo-tag-creator.ts';
import { isLiveJob, jobExpiresAt, jobRow } from './repo-tag-jobs.ts';
import { ringTagJob } from './tag-job-ring.ts';

function isIssuer(service: object | undefined): service is RecordSigner {
  return (
    !!service &&
    typeof Reflect.get(service, 'ready') === 'function' &&
    typeof Reflect.get(service, 'sign') === 'function'
  );
}

export async function issueForJob(
  ctx: ServiceContext,
  admin: Administrator,
  request: RecordIssueRequest,
): Promise<RecordIssueResult> {
  requireAdministrator(admin, request.scope.orgId);
  const signer = ctx.env.RECORD_ISSUER;
  if (!isIssuer(signer)) throw new ForbiddenError();
  const unavailable = await tagsRefusal(ctx, admin.orgId);
  if (unavailable) throw unavailable;
  const now = ctx.clock.now();
  const job = await jobRow(ctx.env.DB, admin.orgId, 'test', request.jobId);
  if (
    !job?.compact ||
    job.createdByType !== 'user' ||
    job.createdById !== admin.userId ||
    job.kind !== 'write' ||
    job.binding !== 'pass' ||
    !job.passId ||
    job.lock !== 'none' ||
    job.targetCount !== 1 ||
    job.doneCount !== 0 ||
    !isLiveJob(job) ||
    job.endedAt !== null ||
    jobExpiresAt(job) <= now ||
    (await creatorLost(ctx.env.DB, job, now))
  )
    throw changed();
  const image = await issueRecord(
    ctx,
    admin,
    request,
    {
      async ready(pin) {
        try {
          return (await signer.ready(pin)) === true;
        } catch {
          // A missing or unavailable binding must not consume an unsigned reservation.
          return false;
        }
      },
      async sign(input) {
        try {
          return await signer.sign(input);
        } catch {
          // A private custody failure may contain material unsuitable for HTTP or telemetry.
          throw changed();
        }
      },
    },
    job,
  );
  // A compact job first becomes visible to the scanner after signing.
  await ringTagJob(
    ctx,
    { orgId: job.orgId, mode: job.mode, scannerId: job.scannerId },
    { id: job.id, expiresAt: jobExpiresAt(job) },
  );
  return { recordId: image.id };
}
