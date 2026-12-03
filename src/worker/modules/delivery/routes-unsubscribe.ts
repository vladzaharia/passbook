import { createRouter } from '../../platform/openapi.ts';
import { ASSET_MISSES_PER_MINUTE, gateMisses, rateLimit } from '../../platform/rate-limit.ts';
import { requestTheme } from '../../ssr/head.ts';
import {
  renderUnsubscribePage,
  type UnsubscribePage,
  unsubscribeStatus,
} from '../../ssr/unsubscribe-page.ts';
import { type C, svc } from '../passes/http.ts';
import { getOrg } from '../passes/repo-read-issuance.ts';
import { PAGE_HEADERS } from '../public/routes.ts';
import { insertSuppression } from './repo-suppression.ts';
import { readUnsubscribeToken } from './suppression.ts';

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
  const ctx = svc(c);
  const token = c.req.param('token');
  const named = await readUnsubscribeToken(ctx.env, token);
  const org = named ? await getOrg(ctx.env.DB, named.orgId) : null;
  if (!org) return page(c, { kind: 'invalid' });
  return page(c, { kind: 'ask', orgName: org.name, action: `/u/${token}` });
});

// Also the target of the List-Unsubscribe-Post one-click request.
unsubscribeRoutes.post('/:token', async (c) => {
  const ctx = svc(c);
  const named = await readUnsubscribeToken(ctx.env, c.req.param('token'));
  const org = named ? await getOrg(ctx.env.DB, named.orgId) : null;
  if (!named || !org) return page(c, { kind: 'invalid' });
  await insertSuppression(ctx.env.DB, {
    id: ctx.ids.id(),
    scope: 'org',
    orgId: named.orgId,
    recipientKey: named.recipientKey,
    reason: 'unsubscribe',
    now: ctx.clock.now(),
  });
  ctx.log.info('email.unsubscribed', { code: 'EMAIL_UNSUBSCRIBED', orgId: named.orgId });
  return page(c, { kind: 'done' });
});
