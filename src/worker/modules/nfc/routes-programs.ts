import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import { TagJobProgramStartSchema } from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import {
  TagProgramAbortedSchema,
  TagProgramAbortSchema,
  TagProgramAuthSchema,
  TagProgramProbeSchema,
  TagProgramReauthedSchema,
  TagProgramReauthSchema,
  TagProgramResultAnswerSchema,
  TagProgramResultSchema,
  TagProgramStartedSchema,
  TagProgramStartSchema,
  TagProgramStepSchema,
} from '../../../shared/contracts/nfc-tag-programs.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import type { C } from '../passes/http.ts';
import { requireScanActor, scanActorOf } from '../scan/guard.ts';
import { startProgram } from './program.ts';
import { authProgram } from './program-auth.ts';
import { resultProgram } from './program-commit.ts';
import { resultKeyProgram } from './program-key-result.ts';
import { keyProgramAuthority, refuseRelay } from './program-relay.ts';
import { abortProgram, probeProgram, reauthProgram } from './program-resume.ts';
import { keyingOfProgram } from './repo-keying.ts';
import { programJobOf } from './repo-program-device.ts';
import type { ProgramAuthority } from './repo-programs.ts';
import { jobRow } from './repo-tag-jobs.ts';
import { startRekeyJob } from './tag-job-start.ts';
import { jobTagAuthority } from './tag-jobs-authority.ts';

/** The authority of one call. `transport` is null on a continuation: the hold carries the one it started with. */
type AuthorityOf = (
  c: C,
  transport: string | null,
  hold: { purpose: string } | { id: string },
) => Promise<ProgramAuthority>;

/**
 * A staff device in the iOS or Android app: `/api/v1/scan/tag-programs`. A continuation runs under the job its
 * program started with; a program without one, and a first keying, are refused as a relay.
 */
const scannerAuthority: AuthorityOf = async (c, _transport, hold) => {
  const ctx = serviceContext(c);
  const actor = scanActorOf(c);
  const program =
    'id' in hold ? await programJobOf(ctx.env.DB, actor.orgId, actor.mode, hold.id) : null;
  // First keying hands key material to the relay: a scanner credential never relays it, whatever its report or transport says.
  // A blank belongs to a `key` job's own keying (BK-S1), and to no other call.
  if (!program?.jobId) throw refuseRelay(ctx, actor.orgId, 'job');
  const job = await jobRow(ctx.env.DB, actor.orgId, actor.mode, program.jobId);
  if (program.purpose === 'blank') {
    if (job?.kind !== 'key') throw refuseRelay(ctx, actor.orgId, 'job');
    const keying = await keyingOfProgram(
      ctx.env.DB,
      actor.orgId,
      actor.mode,
      'id' in hold ? hold.id : '',
    );
    if (!keying || keying.jobId !== job.id || !keying.transport)
      throw refuseRelay(ctx, actor.orgId, 'job');
    const a = await jobTagAuthority(ctx, actor, job, { live: false, transport: keying.transport });
    a.keying = { id: keying.id, transport: keying.transport, programId: keying.programId };
    return a;
  }
  if (job?.kind !== 'rekey') throw refuseRelay(ctx, actor.orgId, 'job');
  return jobTagAuthority(ctx, actor, job, { live: false });
};

/** An `nfc:keys` or `nfc:program` key of the org: `/api/v1/nfc/tag-programs`. */
const keyAuthority: AuthorityOf = (c, transport) =>
  keyProgramAuthority(serviceContext(c), c.var.auth, transport);

const IdParam = z.object({ id: IdSchema });
/** A key job's result names its `jobId` and takes its bind from the job row; the plain result is unchanged. */
const ResultBody = TagProgramResultSchema.extend({ jobId: IdSchema.optional() });

/**
 * Secure tag setup, relayed: the app or the API carries APDUs between the tag and the Worker, which holds the
 * keys. Each call re-checks the relay rule (`program-relay.ts`); a refusal is 403 `TAG_PROGRAM_RELAY`.
 */
function registerProgramRoutes(
  router: OpenAPIHono<AppBindings>,
  tag: string,
  authorityOf: AuthorityOf,
  auth?: { scope: readonly ['nfc:keys', 'nfc:program']; capability: 'org:manage' },
): void {
  const base = { ...(auth ? { auth } : {}) };
  register(
    router,
    tag,
    {
      ...base,
      method: 'post',
      path: '/tag-programs/{id}/auth',
      summary: 'Answer auth part 2',
      params: IdParam,
      body: TagProgramAuthSchema,
      response: TagProgramStepSchema,
    },
    async (c) => {
      const a = await authorityOf(c, null, { id: c.req.valid('param').id });
      return c.json(
        await authProgram(serviceContext(c), a, c.req.valid('param').id, c.req.valid('json')),
      );
    },
  );
  register(
    router,
    tag,
    {
      ...base,
      method: 'post',
      path: '/tag-programs/{id}/probe',
      summary: 'Report the tag key versions',
      params: IdParam,
      body: TagProgramProbeSchema,
      response: TagProgramStepSchema,
    },
    async (c) => {
      const a = await authorityOf(c, null, { id: c.req.valid('param').id });
      return c.json(
        await probeProgram(serviceContext(c), a, c.req.valid('param').id, c.req.valid('json')),
      );
    },
  );
  register(
    router,
    tag,
    {
      ...base,
      method: 'post',
      path: '/tag-programs/{id}/reauth',
      summary: 'Answer the second authentication',
      params: IdParam,
      body: TagProgramReauthSchema,
      response: TagProgramReauthedSchema,
    },
    async (c) => {
      const a = await authorityOf(c, null, { id: c.req.valid('param').id });
      return c.json(
        await reauthProgram(serviceContext(c), a, c.req.valid('param').id, c.req.valid('json')),
      );
    },
  );
  register(
    router,
    tag,
    {
      ...base,
      method: 'post',
      path: '/tag-programs/{id}/result',
      summary: 'Finish setting up a TrueTag',
      params: IdParam,
      body: ResultBody,
      response: TagProgramResultAnswerSchema,
    },
    async (c) => {
      const a = await authorityOf(c, null, { id: c.req.valid('param').id });
      const body = c.req.valid('json');
      const ctx = serviceContext(c);
      const id = c.req.valid('param').id;
      const { jobId, ...rest } = body;
      if (jobId) return c.json(await resultKeyProgram(ctx, a, id, { ...rest, jobId }));
      // A job is the authority: its own target is the bind, never a device's.
      if (a.jobKind === 'key')
        throw new ConflictError('This is not the job’s tag.', 'TAG_JOB_MISMATCH');
      return c.json(await resultProgram(ctx, a, id, rest));
    },
  );
  register(
    router,
    tag,
    {
      ...base,
      method: 'post',
      path: '/tag-programs/{id}/abort',
      summary: 'Stop setting up a TrueTag',
      params: IdParam,
      body: TagProgramAbortSchema,
      response: TagProgramAbortedSchema,
    },
    async (c) => {
      const a = await authorityOf(c, null, { id: c.req.valid('param').id });
      return c.json(
        await abortProgram(serviceContext(c), a, c.req.valid('param').id, c.req.valid('json')),
      );
    },
  );
}

/**
 * `/api/v1/scan/tag-programs`. The guard lets a screen or a staff-less device through to the relay check, so
 * every refusal reads the same (`TAG_PROGRAM_RELAY`) and the guard's own refusals do not tell them apart.
 */
export function registerScanProgramRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use(
    '/tag-programs/*',
    requireScanActor({
      capability: 'scanning:manage',
      staffOptional: true,
      screens: true,
      help: true,
    }),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/tag-programs',
      summary: 'Start setting up a Secure tag',
      body: z.union([TagJobProgramStartSchema, TagProgramStartSchema]),
      response: TagProgramStartedSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const body = c.req.valid('json');
      if ('jobId' in body) return c.json(await startRekeyJob(ctx, scanActorOf(c), body));
      if (body.purpose === 'blank') throw refuseRelay(ctx, scanActorOf(c).orgId, 'blank');
      throw new ForbiddenError('Start this from a tag job.', 'TAG_JOB_REQUIRED');
    },
  );
  registerProgramRoutes(scanRoutes, 'scan', scannerAuthority);
}

/** `/api/v1/nfc/tag-programs`: a live `nfc:keys` or `nfc:program` key of the org drives its own reader. */
export function registerKeyProgramRoutes(nfcRoutes: OpenAPIHono<AppBindings>): void {
  const auth = { scope: ['nfc:keys', 'nfc:program'], capability: 'org:manage' } as const;
  register(
    nfcRoutes,
    'nfc-programs',
    {
      auth,
      method: 'post',
      path: '/tag-programs',
      summary: 'Start setting up a Secure tag',
      body: TagProgramStartSchema,
      response: TagProgramStartedSchema,
    },
    async (c) => {
      const body = c.req.valid('json');
      const a = await keyAuthority(c, body.transport ?? '', { purpose: body.purpose });
      return c.json(await startProgram(serviceContext(c), a, body));
    },
  );
  registerProgramRoutes(nfcRoutes, 'nfc-programs', keyAuthority, auth);
}
