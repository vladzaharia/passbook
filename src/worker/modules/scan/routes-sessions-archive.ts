import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { ScanningSessionDetailSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { writer } from './routes-sessions-key.ts';
import { archiveScanningSession, restoreScanningSession } from './scanning-session-archive.ts';
import { scopedScanningView } from './scanning-workspace.ts';

type Router = ReturnType<typeof createRouter>;

/** Same authority as End; no plan gate, so an org over its device limit can still clean up. */
const AUTH = { scope: 'scanning:write', capability: 'scanning:manage' } as const;

/** Archive and restore a session. Registered before the session guard. */
export function registerSessionArchive(router: Router): void {
  const routes = [
    {
      path: '/{id}/archive',
      summary: 'Archive a scanning session: ends it, signs its devices out and makes it read-only',
      run: archiveScanningSession,
    },
    {
      path: '/{id}/restore',
      summary: 'Restore an archived scanning session (it stays ended)',
      run: restoreScanningSession,
    },
  ] as const;
  for (const { path, summary, run } of routes)
    register(
      router,
      'scanners',
      {
        method: 'post',
        path,
        summary,
        auth: AUTH,
        params: IdParamSchema,
        response: ScanningSessionDetailSchema,
      },
      async (c) => {
        const w = await writer(c, c.req.valid('param').id, false);
        return c.json(
          scopedScanningView(
            await run(w.ctx, w.actorId, w.row.id, w.authority, w.countAuthority),
            w.row.org_id,
          ),
        );
      },
    );
}
