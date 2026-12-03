import { createRouter } from '../../platform/openapi.ts';
import { ASSET_MISSES_PER_MINUTE, gateMisses, rateLimit } from '../../platform/rate-limit.ts';
import { requestTheme } from '../../ssr/head.ts';
import {
  renderUnsubscribePage,
  type UnsubscribePage,
  unsubscribeStatus,
} from '../../ssr/unsubscribe-page.ts';
import { type C, svc } from '../passes/http.ts';
import { PAGE_HEADERS } from '../public/routes.ts';
import { unsubscribe, unsubscribeOrgName } from './unsubscribe-service.ts';

/** /u/:token: the unsubscribe link in holder pass mail. The signed token is the only credential. */
export const unsubscribeRoutes = createRouter();
unsubscribeRoutes.use('/:token', gateMisses(ASSET_MISSES_PER_MINUTE));
unsubscribeRoutes.use('/:token', rateLimit('RL_PUBLIC'));

const page = (c: C, body: UnsubscribePage) =>
  c.html(
    renderUnsubscribePage(body, c.var.nonce, requestTheme(c)),
    unsubscribeStatus(body),
    PAGE_HEADERS,
  );

// A mail scanner's GET must not unsubscribe anyone: it only asks.
unsubscribeRoutes.get('/:token', async (c) => {
  const token = c.req.param('token');
  const orgName = await unsubscribeOrgName(svc(c), token);
  if (orgName === null) return page(c, { kind: 'invalid' });
  return page(c, { kind: 'ask', orgName, action: `/u/${token}` });
});

// Also the target of the List-Unsubscribe-Post one-click request.
unsubscribeRoutes.post('/:token', async (c) =>
  page(c, { kind: (await unsubscribe(svc(c), c.req.param('token'))) ? 'done' : 'invalid' }),
);
