import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { KitPrintRequestSchema } from '../../../shared/contracts/scan-practice.ts';
import { modeOf } from '../../platform/auth.ts';
import { UnauthenticatedError, ValidationError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import { loadScanningSession } from '../scan/scanning-sessions.ts';
import { assertWritable } from '../scan/scanning-session-fence.ts';
import { sessionAuthority } from '../scan/target-authority.ts';
import { renderDoorGuide } from './staff-kit-door.ts';
import { loadDoorInput } from './staff-kit-session.ts';

/** The Door guide as a PDF for one scanning session: two pages per copy, at the requested paper size. */
export function registerStaffKitRoutes(router: ReturnType<typeof createRouter>): void {
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: '/{id}/staff-kit/door-guide',
      summary: 'The Door guide for a session as a PDF',
      params: IdParamSchema,
      body: KitPrintRequestSchema,
      binary: 'application/pdf',
    },
    async (c) => {
      const ctx = serviceContext(c);
      const req = c.req.valid('json');
      const auth = authOf(c);
      if (auth.kind !== 'session') throw new UnauthenticatedError();
      if (!req.pieces.includes('door_guide'))
        throw new ValidationError('Only the Door guide is available yet.');
      const row = await loadScanningSession(ctx, c.req.valid('param').id, modeOf(auth));
      await sessionAuthority(ctx, auth, row.org_id, 'scanning:read');
      assertWritable(row);
      await enforceRateLimit(ctx.env, 'RL_TEMPLATE_UPLOAD', `staff-kit:org:${row.org_id}`);
      const input = await loadDoorInput(ctx, row, req);
      const bytes = await renderDoorGuide(ctx.env.ASSETS, input, {
        paper: req.paper,
        copies: req.stations.door ?? 1,
        greyscale: req.greyscale === true,
      });
      return new Response(bytes, {
        headers: {
          'content-type': 'application/pdf',
          'cache-control': 'private, no-store',
          'content-disposition': 'attachment; filename="door-guide.pdf"',
          'x-content-type-options': 'nosniff',
        },
      });
    },
  );
}
