import { z } from 'zod';
import { IdParamSchema, IdSchema } from '../../../shared/contracts/common.ts';
import {
  ScanJoinCodeCreateSchema,
  ScanJoinCodeListSchema,
  ScanJoinCodeSchema,
} from '../../../shared/contracts/scanning-sessions-doors.ts';
import { currentUserId, modeOf } from '../../platform/auth.ts';
import { UnauthenticatedError } from '../../platform/errors.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { clientIp } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, type C } from '../passes/http.ts';
import { listJoinCodes, mintJoinCode, revokeJoinCode } from './join-code-admin.ts';
import { assertWritable } from './scanning-session-fence.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { sessionAuthority } from './target-authority.ts';

type Router = ReturnType<typeof createRouter>;
const CodeParamsSchema = z.object({ id: IdSchema, codeId: IdSchema });

/** The door and the caller: a console session that manages scanning in the door's org. Registered after the session guard. */
async function caller(c: C, id: string, capability: 'scanning:manage' | 'scanning:read') {
  const ctx = serviceContext(c);
  const auth = authOf(c);
  if (auth.kind !== 'session') throw new UnauthenticatedError();
  const row = await loadScanningSession(ctx, id, modeOf(auth));
  const authority = await sessionAuthority(ctx, auth, row.org_id, capability);
  return { ctx, row, authority, userId: currentUserId(c) };
}

/** Join codes of a door: admin-minted, shown once, console session only. */
export function registerJoinCodes(router: Router): void {
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: '/{id}/join-codes',
      summary: 'Mint a join code for a door',
      params: IdParamSchema,
      body: ScanJoinCodeCreateSchema,
      response: ScanJoinCodeSchema,
      status: 201,
    },
    async (c) => {
      const { ctx, row, authority, userId } = await caller(
        c,
        c.req.valid('param').id,
        'scanning:manage',
      );
      assertWritable(row);
      const made = await mintJoinCode(
        ctx,
        userId,
        row,
        c.req.valid('json'),
        new URL(c.req.url).origin,
        authority,
        ipPrefix(clientIp(c)),
      );
      return c.json(made, 201, { 'cache-control': 'no-store' });
    },
  );
  register(
    router,
    'scanners',
    {
      method: 'get',
      path: '/{id}/join-codes',
      summary: 'Live join codes of a door (never the codes)',
      params: IdParamSchema,
      response: ScanJoinCodeListSchema,
    },
    async (c) => {
      const { ctx, row } = await caller(c, c.req.valid('param').id, 'scanning:read');
      return c.json({ items: await listJoinCodes(ctx, row) }, 200, {
        'cache-control': 'no-store',
      });
    },
  );
  register(
    router,
    'scanners',
    {
      method: 'delete',
      path: '/{id}/join-codes/{codeId}',
      summary: 'Revoke a join code',
      params: CodeParamsSchema,
      status: 204,
    },
    async (c) => {
      const { id, codeId } = c.req.valid('param');
      const { ctx, row, authority, userId } = await caller(c, id, 'scanning:manage');
      assertWritable(row);
      await revokeJoinCode(ctx, userId, row, codeId, authority, ipPrefix(clientIp(c)));
      return c.body(null, 204);
    },
  );
}
