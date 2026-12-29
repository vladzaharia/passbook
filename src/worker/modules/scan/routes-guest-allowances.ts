import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  GuestAllowancePageSchema,
  GuestAllowanceQuerySchema,
  GuestAllowanceRequestSchema,
  GuestAllowanceSchema,
} from '../../../shared/contracts/scan-guest-allowances.ts';
import {
  GuestTicketPageSchema,
  GuestTicketQuerySchema,
  GuestTicketRequestSchema,
  GuestTicketSchema,
} from '../../../shared/contracts/scan-guest-tickets.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { type C, tenantAuthorityOf } from '../passes/http.ts';
import { captureEventAuthority, eventTarget } from './events.ts';
import { assignGuestAllowance, guestAllowancePage } from './guest-allowances.ts';
import { assignGuestTicket, guestTicketPage } from './guest-tickets.ts';

async function manager(c: C, id: string) {
  const ctx = serviceContext(c);
  const auth = c.var.auth;
  if (auth?.kind !== 'session' || auth.mode !== 'test') throw new ForbiddenError();
  const event = await eventTarget(ctx, id);
  if (event?.mode !== 'test') throw new ForbiddenError();
  const authority = await captureEventAuthority(
    ctx,
    auth,
    await tenantAuthorityOf(ctx, auth, event.orgId, 'scanning:manage'),
  );
  if (authority.kind !== 'session') throw new ForbiddenError();
  c.header('cache-control', 'private, no-store');
  return { ctx, authority };
}

export function registerGuestAllowances(routes: ReturnType<typeof createRouter>, tag: string) {
  register(
    routes,
    tag,
    {
      method: 'get',
      path: '/{id}/guest-tickets',
      summary: 'List passes available for a Test guest ticket',
      params: IdParamSchema,
      query: GuestTicketQuerySchema,
      response: GuestTicketPageSchema,
    },
    async (c) => {
      const id = c.req.valid('param').id;
      const { ctx, authority } = await manager(c, id);
      return c.json(await guestTicketPage(ctx, authority, id, c.req.valid('query').cursor));
    },
  );
  register(
    routes,
    tag,
    {
      method: 'post',
      path: '/{id}/guest-tickets',
      summary: 'Assign a Test guest ticket for one event',
      params: IdParamSchema,
      body: GuestTicketRequestSchema,
      response: GuestTicketSchema,
    },
    async (c) => {
      const id = c.req.valid('param').id;
      const { ctx, authority } = await manager(c, id);
      return c.json(await assignGuestTicket(ctx, authority, id, c.req.valid('json')));
    },
  );
  register(
    routes,
    tag,
    {
      method: 'get',
      path: '/{id}/guest-allowances',
      summary: 'List event memberships and included guests',
      params: IdParamSchema,
      query: GuestAllowanceQuerySchema,
      response: GuestAllowancePageSchema,
    },
    async (c) => {
      const id = c.req.valid('param').id;
      const { ctx, authority } = await manager(c, id);
      return c.json(await guestAllowancePage(ctx, authority, id, c.req.valid('query').cursor));
    },
  );
  register(
    routes,
    tag,
    {
      method: 'post',
      path: '/{id}/guest-allowances',
      summary: 'Allow up to two guests per membership, with zero to two included',
      params: IdParamSchema,
      body: GuestAllowanceRequestSchema,
      response: GuestAllowanceSchema,
    },
    async (c) => {
      const id = c.req.valid('param').id;
      const { ctx, authority } = await manager(c, id);
      return c.json(await assignGuestAllowance(ctx, authority, id, c.req.valid('json')));
    },
  );
}
