import { HOLDER_LIVE_SOURCE } from '../../../shared/holder-live.ts';
import { PASS_SAVE_SOURCE, PASS_SW_SOURCE } from '../../../shared/pass-offline.ts';
import { createLiveCodeMotion } from '../../../web/lib/live-code-motion.ts';
import { createRouter } from '../../platform/openapi.ts';
import { isTokenShape } from './service.ts';

const SCRIPT_HEADERS = {
  'content-type': 'text/javascript; charset=utf-8',
  'cache-control': 'no-cache',
  'x-content-type-options': 'nosniff',
};

/**
 * The door view's offline worker, scope-limited by its registration to one token's page, and the
 * save controls that register it. Both are static: no token, no pass data.
 */
export const swRoutes = createRouter();
swRoutes.get('/sw.js', () => new Response(PASS_SW_SOURCE, { headers: SCRIPT_HEADERS }));
/**
 * The door's live script: the code controller, then the plate's motion. The motion module is
 * self-contained, so its text runs as is; the glue gives it every plate mark and a new code.
 */
export const DOOR_LIVE_SOURCE = `${HOLDER_LIVE_SOURCE}(() => {
  const root = document.querySelector('[data-live]');
  if (!root) return;
  // A bundler that keeps names (wrangler's default) leaves __name(fn, "name") calls in the text.
  const motion = ((__name) => (${createLiveCodeMotion.toString()}))((f) => f)();
  const handles = [...root.querySelectorAll('[data-plate] svg')].map((svg) => motion.attach(svg));
  const img = root.querySelector('[data-live-img]');
  if (img && typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      for (const h of handles) h.fresh();
    }).observe(img, { attributes: true, attributeFilter: ['src'] });
  }
})();
`;
swRoutes.get('/live.js', () => new Response(DOOR_LIVE_SOURCE, { headers: SCRIPT_HEADERS }));
swRoutes.get('/save.js', () => new Response(PASS_SAVE_SOURCE, { headers: SCRIPT_HEADERS }));

// The saved door view's relative "back" link (./, so its HTML holds no token) lands here.
swRoutes.get('/:token/', (c) => {
  const token = c.req.param('token');
  return isTokenShape(token) ? c.redirect(`/p/${token}`, 308) : c.text('Not found', 404);
});
