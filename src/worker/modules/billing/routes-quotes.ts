import type { Context } from 'hono';
import { QuoteFiguresSchema, QuoteInputSchema } from '../../../shared/contracts/quotes.ts';
import {
  AcceptQuoteSchema,
  CreateQuoteSchema,
  PatchQuoteSchema,
  QuoteAcceptedSchema,
  QuoteListQuerySchema,
  QuoteListSchema,
  QuoteParamsSchema,
  QuoteRevisionSchema,
  QuoteSchema,
} from '../../../shared/contracts/quotes-saved.ts';
import { platformActorOf } from '../../platform/actor.ts';
import type { AppBindings } from '../../platform/context.ts';
import { BadRequestError } from '../../platform/errors.ts';
import { idempotencyKeyHeader } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { idpIdempotent } from '../idp/idempotent.ts';
import { acceptQuote } from './service-quote-accept.ts';
import { patchQuote, saveQuote } from './service-quote-save.ts';
import { expireQuote, sendQuote } from './service-quote-status.ts';
import { listSavedQuotes, readQuote } from './service-quote-view.ts';
import { estimateQuote } from './service-quotes.ts';

/** Mount at /api/v1/platform. The Enterprise pricing guide and saved quotes (10-plan.md §5a.4). */
export const platformQuoteRoutes = createRouter();

/** A quote carries cost and margin: every route, the reads too, is a money route. */
const auth = { platform: 'platform:catalog', key: true, money: true } as const;
class Unseen extends Error {}
/** For a key a personal org is an unknown one: the service gets an id no org has, so every answer and its order match. */
async function seen(c: Context<AppBindings>, orgId: string): Promise<string> {
  try {
    await assertKeyMayReadOrg(serviceContext(c), c.var.auth, orgId, () => new Unseen());
    return orgId;
  } catch (error) {
    if (error instanceof Unseen) return 'unseen-org';
    throw error;
  }
}
const BASE = ['CATALOG_NOT_FOUND', 'ORG_NOT_FOUND', 'PLAN_ORG_KIND_MISMATCH'];
const GUARD = ['QUOTE_BELOW_FLOOR', 'QUOTE_MARGIN_TOO_LOW'];
const STATE = ['QUOTE_NOT_FOUND', 'QUOTE_EXPIRED', 'QUOTE_CHANGED'];

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/quotes/estimate',
    summary:
      'Work out the floor, suggested and list-equivalent prices for Enterprise terms; saves nothing',
    body: QuoteInputSchema,
    response: QuoteFiguresSchema,
    codes: ['CATALOG_NOT_FOUND'],
    auth,
  },
  async (c) => c.json(await estimateQuote(serviceContext(c), c.req.valid('json'))),
);

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/quotes',
    summary: 'Save an Enterprise quote as a draft; the server works out the figures',
    body: CreateQuoteSchema,
    response: QuoteSchema,
    status: 201,
    codes: [...BASE, ...GUARD, 'QUOTE_EXPIRY_INVALID'],
    auth,
  },
  async (c) => {
    const body = c.req.valid('json');
    const named = body.input.customer;
    if (named.orgId) named.orgId = await seen(c, named.orgId);
    const actor = requestActor(c);
    const admin = platformActorOf(c, { scope: 'platform:catalog' });
    return idpIdempotent(c, body, 201, (ctx) => saveQuote(ctx, actor, admin, body));
  },
);

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'get',
    path: '/billing/quotes',
    summary: 'List saved Enterprise quotes, newest first',
    query: QuoteListQuerySchema,
    response: QuoteListSchema,
    codes: [],
    auth,
  },
  async (c) => c.json(await listSavedQuotes(serviceContext(c), c.req.valid('query'))),
);

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'get',
    path: '/billing/quotes/{id}',
    summary: 'Read a saved Enterprise quote',
    params: QuoteParamsSchema,
    response: QuoteSchema,
    codes: ['QUOTE_NOT_FOUND'],
    auth,
  },
  async (c) => c.json(await readQuote(serviceContext(c), c.req.valid('param').id)),
);

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'patch',
    path: '/billing/quotes/{id}',
    summary: 'Change a draft quote; the figures are worked out again',
    params: QuoteParamsSchema,
    body: PatchQuoteSchema,
    response: QuoteSchema,
    codes: [...STATE, ...BASE, ...GUARD, 'QUOTE_NOT_DRAFT', 'QUOTE_EXPIRY_INVALID'],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const named = body.input?.customer;
    if (named?.orgId) named.orgId = await seen(c, named.orgId);
    const actor = requestActor(c);
    const admin = platformActorOf(c, { scope: 'platform:catalog' });
    return idpIdempotent(c, { id, ...body }, 200, (ctx) => patchQuote(ctx, actor, admin, id, body));
  },
);

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/quotes/{id}/send',
    summary: 'Send a draft quote: its terms are fixed from then on',
    params: QuoteParamsSchema,
    body: QuoteRevisionSchema,
    response: QuoteSchema,
    codes: [...STATE, ...BASE, ...GUARD, 'QUOTE_NOT_DRAFT', 'QUOTE_STALE', 'CATALOG_PLAN_MISSING'],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const actor = requestActor(c);
    const admin = platformActorOf(c, { scope: 'platform:catalog' });
    return idpIdempotent(c, { id, ...body }, 200, (ctx) =>
      sendQuote(ctx, actor, admin, id, body.revision),
    );
  },
);

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/quotes/{id}/expire',
    summary: 'End a draft or sent quote now',
    params: QuoteParamsSchema,
    body: QuoteRevisionSchema,
    response: QuoteSchema,
    codes: ['QUOTE_NOT_FOUND', 'QUOTE_NOT_OPEN', 'QUOTE_CHANGED'],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const actor = requestActor(c);
    const admin = platformActorOf(c, { scope: 'platform:catalog' });
    return idpIdempotent(c, { id, ...body }, 200, (ctx) =>
      expireQuote(ctx, actor, admin, id, body.revision),
    );
  },
);

register(
  platformQuoteRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/quotes/{id}/accept',
    summary:
      "Accept a saved quote for an organization: its terms become the org's Enterprise overlay",
    params: QuoteParamsSchema,
    body: AcceptQuoteSchema,
    response: QuoteAcceptedSchema,
    codes: [
      ...STATE,
      ...BASE,
      ...GUARD,
      'IDEMPOTENCY_KEY_REQUIRED',
      'QUOTE_NOT_OPEN',
      'QUOTE_ORG_MISMATCH',
      'QUOTE_STALE',
      'CATALOG_PLAN_MISSING',
      'ADDON_NOT_FOUND',
      'OVERLAY_VALUE_INVALID',
      'OVERLAY_BELOW_FLOOR',
      'BILLING_CHANGED',
      'ORG_PERSONAL',
      'ORG_INACTIVE',
    ],
    auth,
  },
  async (c) => {
    if (idempotencyKeyHeader(c.req.header('idempotency-key')) === undefined)
      throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    body.orgId = await seen(c, body.orgId);
    const actor = requestActor(c);
    const admin = platformActorOf(c, { scope: 'platform:catalog' });
    return idpIdempotent(c, { id, ...body }, 200, async (ctx) => {
      const done = await acceptQuote(ctx, actor, admin, id, body);
      return { quote: done.quote, overlay: { ...done.overlay, projection: 'pending' as const } };
    });
  },
);
