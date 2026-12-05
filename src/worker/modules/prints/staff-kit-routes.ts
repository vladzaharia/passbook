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
import { renderPracticePack } from './staff-kit-practice.ts';
import { loadPracticeInput } from './staff-kit-practice-session.ts';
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
      const door = req.pieces.includes('door_guide');
      const pack = req.pieces.includes('practice_pack');
      if (door === pack)
        throw new ValidationError('Print the Door guide or the Practice pack, one at a time.');
      const row = await loadScanningSession(ctx, c.req.valid('param').id, modeOf(auth));
      await sessionAuthority(ctx, auth, row.org_id, 'scanning:read');
      assertWritable(row);
      await enforceRateLimit(ctx.env, 'RL_TEMPLATE_UPLOAD', `staff-kit:org:${row.org_id}`);
      const greyscale = req.greyscale === true;
      const bytes = pack
        ? await renderPracticePack(ctx.env.ASSETS, await loadPracticeInput(ctx, row, req), {
            greyscale,
          })
        : await renderDoorGuide(ctx.env.ASSETS, await loadDoorInput(ctx, row, req), {
            paper: req.paper,
            copies: req.stations.door ?? 1,
            greyscale,
          });
      return new Response(bytes, {
        headers: {
          'content-type': 'application/pdf',
          'cache-control': 'private, no-store',
          'content-disposition': `attachment; filename="${pack ? 'rehearsal-guide' : 'door-guide'}.pdf"`,
          'x-content-type-options': 'nosniff',
        },
      });
    },
  );
}
