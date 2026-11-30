import { IdParamSchema, type Mode } from '../../../shared/contracts/common.ts';
import {
  ScanHelpAdminListSchema,
  ScanHelpAdminQuerySchema,
  ScanHelpRequestSchema,
} from '../../../shared/contracts/scan-help.ts';
import { type AuthContext, modeOf } from '../../platform/auth.ts';
import { NotFoundError, UnauthenticatedError, ValidationError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { findHelpForAdmin, listHelpForAdmin } from './help-admin.ts';
import { orgOf } from './key-credentials.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { sessionAuthority } from './target-authority.ts';

/** Same scope as the session reads; the handler proves `scanning:read` in the target's org. */
const READ = { scope: 'scan-setup:read' } as const;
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
    if (auth.kind === 'api_key') {
      orgId = orgOf(auth, undefined);
      await tenantAuthorityOf(ctx, auth, orgId, 'scanning:read');
    } else {
      if (!query.sessionId)
        throw new ValidationError('Invalid request.', [
          { path: 'sessionId', message: 'Required', code: 'invalid_type' },
        ]);
      orgId = (await loadScanningSession(ctx, query.sessionId, mode)).org_id;
      await sessionAuthority(ctx, auth, orgId, 'scanning:read');
    }
    return c.json(await listHelpForAdmin(ctx, orgId, mode, query));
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
      throw error instanceof NotFoundError ? notFound() : error;
    }
    return c.json(await found.read());
  },
);
