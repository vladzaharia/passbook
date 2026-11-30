import { IdParamSchema, type Mode } from '../../../shared/contracts/common.ts';
import {
  ScanHelpAdminListSchema,
  ScanHelpAdminQuerySchema,
  ScanHelpAdminResolveSchema,
  ScanHelpRequestSchema,
} from '../../../shared/contracts/scan-help.ts';
import { type AuthContext, currentUserId, modeOf } from '../../platform/auth.ts';
import {
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { findHelpForAdmin, listHelpForAdmin, resolveHelpForAdmin } from './help-admin.ts';
import { orgOf } from './key-credentials.ts';
import { sessionOfScanner } from './repo-help-admin.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { sessionAuthority } from './target-authority.ts';

/** Same scope as the session reads; the handler proves `scanning:read` in the target's org. */
const READ = { scope: 'scan-setup:read' } as const;
const WRITE = { human: true, requestMode: true } as const;
const notFound = () => new NotFoundError('Request not found.', 'HELP_NOT_FOUND');

export const scanHelpAdminRoutes = createRouter();

function principal(auth: AuthContext | undefined): AuthContext & { kind: 'session' | 'api_key' } {
  if (auth?.kind !== 'session' && auth?.kind !== 'api_key') throw new UnauthenticatedError();
  return auth;
}

register(
  scanHelpAdminRoutes,
  'scanners',
  {
    method: 'get',
    path: '/',
    summary: 'Help requests',
    auth: READ,
    query: ScanHelpAdminQuerySchema,
    response: ScanHelpAdminListSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const auth = principal(authOf(c));
    const mode: Mode = modeOf(auth);
    const query = c.req.valid('query');
    let orgId: string;
    let sessionId = query.sessionId;
    if (auth.kind === 'api_key') {
      orgId = orgOf(auth, undefined);
      await tenantAuthorityOf(ctx, auth, orgId, 'scanning:read');
    } else {
      if (!query.sessionId && !query.scannerId)
        throw new ValidationError('Invalid request.', [
          { path: 'sessionId', message: 'Required', code: 'invalid_type' },
        ]);
      // A scanner alone names its session: the list stays inside it, and the same authority applies.
      const home = query.sessionId
        ? null
        : await sessionOfScanner(ctx.env.DB, mode, query.scannerId ?? '');
      if (!query.sessionId && !home) throw notFound();
      sessionId = query.sessionId ?? home?.sessionId;
      orgId = (await loadScanningSession(ctx, sessionId ?? '', mode)).org_id;
      await sessionAuthority(ctx, auth, orgId, 'scanning:read');
    }
    return c.json(await listHelpForAdmin(ctx, orgId, mode, { ...query, sessionId }));
  },
);

register(
  scanHelpAdminRoutes,
  'scanners',
  {
    method: 'get',
    path: '/{id}',
    summary: 'Help request',
    auth: READ,
    params: IdParamSchema,
    response: ScanHelpRequestSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const auth = principal(authOf(c));
    const found = await findHelpForAdmin(ctx, modeOf(auth), c.req.valid('param').id);
    if (!found || (auth.kind === 'api_key' && auth.orgId !== found.orgId)) throw notFound();
    try {
      if (auth.kind === 'api_key') await tenantAuthorityOf(ctx, auth, found.orgId, 'scanning:read');
      else await sessionAuthority(ctx, auth, found.orgId, 'scanning:read');
    } catch (error) {
      // An outsider reads the same as a missing id.
      throw error instanceof NotFoundError || error instanceof ForbiddenError ? notFound() : error;
    }
    return c.json(await found.read());
  },
);

register(
  scanHelpAdminRoutes,
  'scanners',
  {
    method: 'post',
    path: '/{id}/resolve',
    summary: 'Close a help request',
    auth: WRITE,
    params: IdParamSchema,
    body: ScanHelpAdminResolveSchema,
    response: ScanHelpRequestSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const auth = principal(authOf(c));
    if (auth.kind === 'api_key')
      throw new ForbiddenError('An API key cannot close a help request.', 'API_KEY_NO_APPROVAL');
    const id = c.req.valid('param').id;
    const found = await findHelpForAdmin(ctx, modeOf(auth), id);
    if (!found) throw notFound();
    try {
      await sessionAuthority(ctx, auth, found.orgId, 'scanning:manage');
    } catch (error) {
      throw error instanceof NotFoundError ? notFound() : error;
    }
    return c.json(
      await resolveHelpForAdmin(
        ctx,
        found.orgId,
        modeOf(auth),
        currentUserId(c),
        id,
        c.req.valid('json').outcome,
      ),
    );
  },
);
