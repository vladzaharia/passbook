import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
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
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import type { C } from '../passes/http.ts';
import { requireScanActor, scanActorOf } from '../scan/guard.ts';
import { startProgram } from './program.ts';
import { authProgram } from './program-auth.ts';
import { resultProgram } from './program-commit.ts';
import { keyProgramAuthority, refuseRelay, scannerProgramAuthority } from './program-relay.ts';
import { abortProgram, probeProgram, reauthProgram } from './program-resume.ts';
import { programPurpose } from './repo-program-device.ts';
import type { ProgramAuthority } from './repo-programs.ts';

/** The authority of one call. `transport` is null on a continuation: the hold carries the one it started with. */
type AuthorityOf = (
  c: C,
  transport: string | null,
  hold: { purpose: string } | { id: string },
) => Promise<ProgramAuthority>;

/** A staff device in the iOS or Android app: `/api/v1/scan/tag-programs`. */
const scannerAuthority: AuthorityOf = async (c, transport, hold) => {
  const ctx = serviceContext(c);
  const a = await scannerProgramAuthority(ctx, scanActorOf(c), transport);
  const purpose =
    'purpose' in hold ? hold.purpose : await programPurpose(ctx.env.DB, a.orgId, a.mode, hold.id);
  // First keying hands key material to the relay: a scanner credential never relays it, whatever its report or transport says.
  if (purpose === 'blank') throw refuseRelay(ctx, a.orgId, 'blank');
  return a;
};

/** An `nfc:keys` or `nfc:program` key of the org: `/api/v1/nfc/tag-programs`. */
const keyAuthority: AuthorityOf = (c, transport) =>
  keyProgramAuthority(serviceContext(c), c.var.auth, transport);

const IdParam = z.object({ id: IdSchema });

/**
 * Secure tag setup, relayed: the app or the API carries APDUs between the tag and the Worker, which holds the
 * keys. Each call re-checks the relay rule (`program-relay.ts`); a refusal is 403 `TAG_PROGRAM_RELAY`.
 */
function registerProgramRoutes(
  router: OpenAPIHono<AppBindings>,
  tag: string,
  authorityOf: AuthorityOf,
  auth?: { scope: readonly ['nfc:keys', 'nfc:program']; capability: 'scanning:manage' },
): void {
  const base = { ...(auth ? { auth } : {}) };
  register(
    router,
    tag,
    {
      ...base,
      method: 'post',
      path: '/tag-programs',
      summary: 'Start setting up a Secure tag',
      body: TagProgramStartSchema,
      response: TagProgramStartedSchema,
    },
    async (c) => {
      const body = c.req.valid('json');
      const a = await authorityOf(c, body.transport ?? '', { purpose: body.purpose });
      return c.json(await startProgram(serviceContext(c), a, body));
    },
  );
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
      summary: 'Finish setting up a Secure tag',
      params: IdParam,
      body: TagProgramResultSchema,
      response: TagProgramResultAnswerSchema,
    },
    async (c) => {
      const a = await authorityOf(c, null, { id: c.req.valid('param').id });
      return c.json(
        await resultProgram(serviceContext(c), a, c.req.valid('param').id, c.req.valid('json')),
      );
    },
  );
  register(
    router,
    tag,
    {
      ...base,
      method: 'post',
      path: '/tag-programs/{id}/abort',
      summary: 'Stop setting up a Secure tag',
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
  registerProgramRoutes(scanRoutes, 'scan', scannerAuthority);
}

/** `/api/v1/nfc/tag-programs`: a live `nfc:keys` or `nfc:program` key of the org drives its own reader. */
export function registerKeyProgramRoutes(nfcRoutes: OpenAPIHono<AppBindings>): void {
  registerProgramRoutes(nfcRoutes, 'nfc-programs', keyAuthority, {
    scope: ['nfc:keys', 'nfc:program'],
    capability: 'scanning:manage',
  });
}
