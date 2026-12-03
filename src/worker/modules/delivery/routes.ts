import { z } from 'zod';
import { DeliveryEntrySchema, IdSchema } from '../../../shared/contracts/index.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import {
  authOf,
  passScopeOf,
  requireTenantSessionOrApiKey,
  type TenantPassWrite,
  tenantAuthorityOf,
} from '../passes/http.ts';
import { hideForeign } from '../passes/pass-access.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { listPassDeliveries } from './service.ts';

export const deliveryRoutes = createRouter();
guard(deliveryRoutes, requireTenantSessionOrApiKey('passes:read'));

/** An org-bound key may omit `orgId`, as on the other tenant lists. */
const query = z.object({ orgId: IdSchema.optional(), passId: IdSchema });

register(
  deliveryRoutes,
  'delivery',
  {
    method: 'get',
    path: '/',
    summary: 'Outbox entries for a pass',
    query,
    response: z.object({ items: z.array(DeliveryEntrySchema) }),
  },
  async (c) => {
    const { passId, ...rest } = c.req.valid('query');
    const auth = authOf(c);
    const orgId = rest.orgId ?? (auth.kind === 'api_key' ? auth.orgId : null);
    if (!orgId)
      throw new ValidationError('Send orgId to choose an organization.', [], 'ORG_REQUIRED');
    const ctx = serviceContext(c);
    const pass = await getPass(ctx.env.DB, passId, passScopeOf(c));
    if (!pass || pass.orgId !== orgId) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
    const authority: TenantPassWrite = await hideForeign(() =>
      tenantAuthorityOf(ctx, authOf(c), pass.orgId, 'passes:read'),
    );
    const rows = await listPassDeliveries(ctx, passId, authority);
    return c.json({
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        state: r.state,
        attempts: r.attempts,
        errorCode: r.errorCode,
        createdAt: r.createdAt,
        finishedAt: r.finishedAt,
      })),
    });
  },
);
