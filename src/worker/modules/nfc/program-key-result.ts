import type { z } from 'zod';
import type { TagJobProgramResultSchema } from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import type {
  TagProgramDoneSchema,
  TagProgramStepSchema,
} from '../../../shared/contracts/nfc-tag-programs.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resultProgram } from './program-commit.ts';
import type { ProgramAuthority } from './repo-programs.ts';
import { jobRow } from './repo-tag-jobs.ts';

type JobResult = z.infer<typeof TagJobProgramResultSchema>;

/** A key job's `/result`: the bind and scope come from the job row, never the device (D4). */
export async function resultKeyProgram(
  ctx: ServiceContext,
  a: ProgramAuthority,
  id: string,
  body: JobResult,
): Promise<z.infer<typeof TagProgramDoneSchema> | z.infer<typeof TagProgramStepSchema>> {
  if (!a.jobId || body.jobId !== a.jobId || a.jobKind !== 'key')
    throw new ConflictError('This is not the job’s tag.', 'TAG_JOB_MISMATCH');
  const job = await jobRow(ctx.env.DB, a.orgId, a.mode, a.jobId);
  if (!job) throw new ConflictError('This job has ended.', 'TAG_JOB_ENDED');
  const { jobId: _jobId, ...rest } = body;
  return resultProgram(ctx, a, id, {
    ...rest,
    ...(job.passId && job.binding ? { bind: { passId: job.passId, scope: job.binding } } : {}),
  } as Parameters<typeof resultProgram>[3]);
}
