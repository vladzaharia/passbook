import {
  ScreenPresetListSchema,
  ScreenPresetsQuerySchema,
  ScreenPreviewRequestSchema,
  ScreenPreviewSchema,
  ScreenSettingsQuerySchema,
  SettingsViewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import { screenPresets, screenPreview, screenSettingsView } from './settings-view.ts';

/** `/api/v1/screen-settings`: one screen kind's settings sheet at org, setup, session or device level. */
export const screenSettingsRoutes = createRouter();
register(
  screenSettingsRoutes,
  'scanners',
  {
    method: 'get',
    path: '/',
    summary: 'Screen settings',
    auth: { scope: 'scan-setup:read', capability: 'scanning:read' },
    query: ScreenSettingsQuerySchema,
    response: SettingsViewSchema,
  },
  async (c) => c.json(await screenSettingsView(serviceContext(c), authOf(c), c.req.valid('query'))),
);

/** `/api/v1/screen-presets`: one gallery of a screen kind. */
export const screenPresetsRoutes = createRouter();
register(
  screenPresetsRoutes,
  'scanners',
  {
    method: 'get',
    path: '/',
    summary: 'Screen presets',
    auth: { scope: 'scan-setup:read', orgSso: 'open' },
    query: ScreenPresetsQuerySchema,
    response: ScreenPresetListSchema,
  },
  (c) => {
    const { kind, gallery } = c.req.valid('query');
    return c.json(screenPresets(serviceContext(c), kind, gallery));
  },
);

/** `/api/v1/screen-preview`: a draft over the fixed sample at a level. Sample data only. */
export const screenPreviewRoutes = createRouter();
register(
  screenPreviewRoutes,
  'scanners',
  {
    method: 'post',
    path: '/',
    summary: 'Screen preview',
    description:
      "Previews a screen kind's settings draft over a fixed sample scan. Carries no holder or pass data.",
    auth: { scope: 'scan-setup:read', capability: 'scanning:read' },
    body: ScreenPreviewRequestSchema,
    response: ScreenPreviewSchema,
  },
  async (c) => c.json(await screenPreview(serviceContext(c), authOf(c), c.req.valid('json'))),
);
