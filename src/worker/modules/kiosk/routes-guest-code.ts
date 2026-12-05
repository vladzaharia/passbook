import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { GuestCodeRotatedSchema } from '../../../shared/contracts/guest-codes.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { actorFor, authOf, passScopeOf, svc } from '../passes/http.ts';
import { tenantPassForWrite } from '../passes/pass-access.ts';
import { rotateGuestCode } from './rotate-guest-code.ts';

/** POST /passes/{id}/guest-code: mounted on the passes router. */
export function registerGuestCodeRoutes(passesRoutes: ReturnType<typeof createRouter>): void {
  register(
    passesRoutes,
    'passes',
    {
      method: 'post',
      path: '/{id}/guest-code',
      // No step-up: kiosk-only, keyed digest, expires with the pass, revokes the previous code.
      // Rate limited and audited instead.
      summary: 'Mint a new guest code; the old code stops working',
      auth: {
        // `scans:write` is the terminal scope and exercises no tenant capability, so a key uses `passes:write`.
        scope: 'passes:write',
        capability: 'passes:operate',
        feature: { key: 'scanning.selfCheckIn', testWaived: true },
      },
      params: IdParamSchema,
      response: GuestCodeRotatedSchema,
      codes: ['PASS_NOT_ACTIVE', 'GUEST_CODE_NOT_ENABLED', 'RATE_LIMITED'],
    },
    async (c) => {
      const ctx = svc(c);
      const id = c.req.valid('param').id;
      const { scope, authority } = await tenantPassForWrite(ctx, authOf(c), id, passScopeOf(c));
      return c.json(await rotateGuestCode(ctx, actorFor(c), id, scope, authority));
    },
  );
}
