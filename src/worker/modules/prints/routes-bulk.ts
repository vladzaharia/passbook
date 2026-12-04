import {
  BulkPrintParamSchema,
  BulkPrintPdfQuerySchema,
  BulkPrintQuerySchema,
  BulkPrintSchema,
  BulkPrintStartedSchema,
  BulkPrintStatusSchema,
} from '../../../shared/contracts/index.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import {
  actorFor,
  assertOrg,
  authOf,
  orgIdOf,
  passScopeOf,
  svc,
  tenantAuthorityOf,
} from '../passes/http.ts';
import { bulkPrintPdf, bulkPrintStatus, startBulkPrint } from './bulk-service.ts';
import { PDF_HEADERS } from './pdf-service.ts';

/** A job belongs to the user or the key that started it. */
function callerIdOf(auth: ReturnType<typeof authOf>): string {
  if (auth.kind === 'session') return auth.userId;
  if (auth.kind === 'api_key') return `key:${auth.keyId}`;
  throw new ForbiddenError();
}

type Router = ReturnType<typeof createRouter>;

/** /api/v1/passes/bulk-print: one combined PDF of a selection (staff sessions with passes:operate). */
export function registerBulkPrintRoutes(passesRoutes: Router): void {
  register(
    passesRoutes,
    'passes',
    {
      method: 'post',
      path: '/bulk-print',
      summary: 'Print up to 50 passes of one org into PDFs by size and face; a job renders them',
      body: BulkPrintSchema,
      status: 202,
      response: BulkPrintStartedSchema,
    },
    async (c) => {
      const body = c.req.valid('json');
      assertOrg(c, body.orgId);
      const ctx = svc(c);
      const auth = authOf(c);
      const authority = await tenantAuthorityOf(ctx, auth, body.orgId, 'passes:operate');
      const scope = { ...passScopeOf(c), orgId: authority.orgId };
      const caller = { authority, userId: callerIdOf(auth), mode: scope.mode, actor: actorFor(c) };
      return c.json(await startBulkPrint(ctx, caller, scope, body.ids, body.face), 202);
    },
  );

  const whoOf = async (c: Parameters<typeof svc>[0], named: string | undefined) => {
    const auth = authOf(c);
    const orgId = orgIdOf(auth, named);
    // The PDF holds the scan barcodes: reading a job needs the operate right that started it, for keys too.
    await tenantAuthorityOf(svc(c), auth, orgId, 'passes:operate');
    // Org admins see every job of the org; anyone else only their own.
    const seeAll = await tenantAuthorityOf(svc(c), auth, orgId, 'org:manage').then(
      () => true,
      () => false,
    );
    return { orgId, userId: callerIdOf(auth), mode: passScopeOf(c).mode, seeAll };
  };

  register(
    passesRoutes,
    'passes',
    {
      method: 'get',
      path: '/bulk-print/{jobId}',
      summary: 'State of a bulk Print job',
      auth: { scope: 'passes:write', capability: 'passes:operate' },
      params: BulkPrintParamSchema,
      query: BulkPrintQuerySchema,
      response: BulkPrintStatusSchema,
    },
    async (c) => {
      const { jobId } = c.req.valid('param');
      const who = await whoOf(c, c.req.valid('query').orgId);
      const status = await bulkPrintStatus(svc(c), who, jobId);
      return c.json(status, 200, { 'cache-control': 'private, no-store' });
    },
  );

  register(
    passesRoutes,
    'passes',
    {
      method: 'get',
      path: '/bulk-print/{jobId}/pdf',
      summary:
        'A finished bulk Print job as a PDF: one part, or every part when `part` is left out',
      auth: { scope: 'passes:write', capability: 'passes:operate' },
      params: BulkPrintParamSchema,
      query: BulkPrintPdfQuerySchema,
    },
    async (c) => {
      const { jobId } = c.req.valid('param');
      const { orgId, part, order } = c.req.valid('query');
      const who = await whoOf(c, orgId);
      const body = await bulkPrintPdf(svc(c), who, jobId, { part, order });
      return new Response(body, {
        headers: {
          ...PDF_HEADERS,
          'content-disposition': `attachment; filename="tickets${part ? `-${part}` : ''}.pdf"`,
        },
      });
    },
  );
}
