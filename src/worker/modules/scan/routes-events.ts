import { limitBody } from '../../platform/body-limit.ts';
import { createRouter, guard } from '../../platform/openapi.ts';
import { requireTenantSession } from '../passes/http.ts';
import { registerEventWrites } from './routes-events-write.ts';
import { registerConsoleInsideRoutes } from './routes-occupancy-console.ts';

/** Console events: /api/v1/scan-events. Mode comes from the console's header, never the body. */
export const scanEventsRoutes = createRouter();
/** Create, edit and archive take a console session or a `scanning:write` key, so they register before the session guard. */
registerEventWrites(scanEventsRoutes);
guard(scanEventsRoutes, requireTenantSession);
scanEventsRoutes.use('*', limitBody(64 * 1024));

const TAG = 'scan-events';
registerConsoleInsideRoutes(scanEventsRoutes, TAG, 'event');
