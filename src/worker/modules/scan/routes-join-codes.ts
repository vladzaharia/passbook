import { z } from 'zod';
import { IdParamSchema, IdSchema } from '../../../shared/contracts/common.ts';
import {
  ScanJoinCodeCreateSchema,
  ScanJoinCodeListSchema,
  ScanJoinCodeSchema,
} from '../../../shared/contracts/scanning-sessions-doors.ts';
import { currentUserId, modeOf } from '../../platform/auth.ts';
import { NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { clientIp } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, type C, tenantAuthorityOf } from '../passes/http.ts';
import { credentialOnce, withoutSecrets } from './credential-once.ts';
import { listJoinCodes, mintJoinCode, revokeJoinCode } from './join-code-admin.ts';
import { charged } from './key-credentials.ts';
import { assertWritable } from './scanning-session-fence.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { sessionAuthority } from './target-authority.ts';

type Router = ReturnType<typeof createRouter>;
const CodeParamsSchema = z.object({ id: IdSchema, codeId: IdSchema });

/** The door and the caller: a console session by membership, or an org-bound key. */
async function caller(c: C, id: string, capability: 'scanning:manage' | 'scanning:read') {
  const ctx = serviceContext(c);
  const auth = authOf(c);
  if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new UnauthenticatedError();
  const row = await loadScanningSession(ctx, id, modeOf(auth));
  if (auth.kind === 'api_key' && auth.orgId !== row.org_id)
    throw new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
  const authority =
    auth.kind === 'api_key'
      ? await tenantAuthorityOf(ctx, auth, row.org_id, capability)
      : await sessionAuthority(ctx, auth, row.org_id, capability);
  const actorId = auth.kind === 'api_key' ? auth.keyId : currentUserId(c);
  return { ctx, row, authority, actorId };
}

/**
 * Join codes of a door: admin-minted, shown once. A console session, or an org-bound key: a live
 * `scanning:admin` key mints and revokes, a `scanning:write` key revokes, a `scan-setup:read` key lists. An app
 * session is refused. Registered before the session guard.
 */
export function registerJoinCodes(router: Router): void {
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: '/{id}/join-codes',
      summary: 'Mint a join code for a door',
      auth: {
        scope: 'scanning:admin',
        capability: 'scanning:manage',
        feature: 'scanning.devices',
      },
      params: IdParamSchema,
      body: ScanJoinCodeCreateSchema,
      response: ScanJoinCodeSchema,
      status: 201,
    },
    async (c) => {
      const { ctx, row, authority, actorId } = await caller(
        c,
        c.req.valid('param').id,
        'scanning:manage',
      );
      assertWritable(row);
      const input = c.req.valid('json');
      c.header('cache-control', 'no-store');
      return credentialOnce<Awaited<ReturnType<typeof mintJoinCode>>>(c, ctx, {
        orgId: row.org_id,
        body: input,
        status: 201,
        execute: (settle, kept) =>
          charged(
            ctx,
            authority,
            1,
            (committed) =>
              mintJoinCode(
                ctx,
                actorId,
                row,
                input,
                new URL(c.req.url).origin,
                authority,
                ipPrefix(clientIp(c)),
                settle,
                committed,
              ),
            kept,
          ),
        redact: (v) => withoutSecrets(ScanJoinCodeSchema, v, ['code', 'url']),
      });
    },
  );
  register(
    router,
    'scanners',
    {
      method: 'get',
      path: '/{id}/join-codes',
      summary: 'Live join codes of a door (never the codes)',
      auth: {
        scope: 'scan-setup:read',
        capability: 'scanning:read',
        feature: 'scanning.devices',
      },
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
      summary: 'Revoke a join code: stops new joins, devices already joined stay until removed',
      auth: {
        scope: ['scanning:write', 'scanning:admin'],
        capability: 'scanning:manage',
        feature: 'scanning.devices',
      },
      params: CodeParamsSchema,
      status: 204,
    },
    async (c) => {
      const { id, codeId } = c.req.valid('param');
      const { ctx, row, authority, actorId } = await caller(c, id, 'scanning:manage');
      await revokeJoinCode(ctx, actorId, row, codeId, authority, ipPrefix(clientIp(c)));
      return c.body(null, 204);
    },
  );
}
