import { IdParamSchema, OkSchema, ResendEmailSchema } from '../../../shared/contracts/index.ts';
import { modeOf } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { requireStepUp, STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { resetPersonalization } from '../holders/service-reset.ts';
import { actorFor, authOf, passScopeOf, svc } from './http.ts';
import { newPassCode } from './new-code.ts';
import { tenantPassForWrite } from './pass-access.ts';
import { resendEmail } from './pass-service-delivery.ts';
import { enableRolling } from './rolling-enable.ts';
import { linkedPassStepUp, steppedUpNow } from './routes-bulk-step-up.ts';

/** Holder email actions. */
export function registerActionRoutes(passesRoutes: ReturnType<typeof createRouter>): void {
  passesRoutes.post('/:id/resend-email', linkedPassStepUp);
  passesRoutes.post('/:id/personalization/reset', requireStepUp(STEP_UP_SECONDS));
  register(
    passesRoutes,
    'passes',
    {
      method: 'post',
      path: '/{id}/personalization/reset',
      summary:
        'Discard the Apple personalization and send the holder a new pass (Idempotency-Key supported)',
      params: IdParamSchema,
      response: OkSchema,
      auth: { human: true },
    },
    async (c) => {
      const ctx = svc(c);
      const auth = authOf(c);
      if (auth.kind !== 'session') throw new ForbiddenError();
      const id = c.req.valid('param').id;
      const { scope, pass, authority } = await tenantPassForWrite(ctx, auth, id, passScopeOf(c));
      const run = async () => {
        await resetPersonalization(ctx, actorFor(c), id, scope, authority);
        return { ok: true as const };
      };
      return idempotentJson(
        c,
        ctx,
        {
          orgId: pass.orgId,
          mode: modeOf(auth),
          principal: principalOf(auth),
          body: { id, reset: true },
        },
        200,
        run,
      );
    },
  );
  register(
    passesRoutes,
    'passes',
    {
      method: 'post',
      path: '/{id}/new-code',
      summary: 'Mint a new scan code; the old code stops working',
      params: IdParamSchema,
      response: OkSchema,
    },
    async (c) => {
      const ctx = svc(c);
      const id = c.req.valid('param').id;
      const { scope, authority } = await tenantPassForWrite(ctx, authOf(c), id, passScopeOf(c));
      await newPassCode(ctx, actorFor(c), id, scope, authority);
      return c.json({ ok: true as const });
    },
  );

  register(
    passesRoutes,
    'passes',
    {
      method: 'post',
      path: '/{id}/rolling',
      summary: 'Start rolling wallet codes on a pass whose template rolls',
      params: IdParamSchema,
      response: OkSchema,
    },
    async (c) => {
      const ctx = svc(c);
      const id = c.req.valid('param').id;
      const { scope, authority } = await tenantPassForWrite(ctx, authOf(c), id, passScopeOf(c));
      await enableRolling(ctx, actorFor(c), id, scope, authority);
      return c.json({ ok: true as const });
    },
  );

  register(
    passesRoutes,
    'passes',
    {
      method: 'post',
      path: '/{id}/resend-email',
      summary: 'Email the pass to the holder (Idempotency-Key supported)',
      params: IdParamSchema,
      body: ResendEmailSchema,
      status: 202,
      response: OkSchema,
    },
    async (c) => {
      const ctx = svc(c);
      const id = c.req.valid('param').id;
      const body = c.req.valid('json');
      const auth = authOf(c);
      const { scope, pass, authority } = await tenantPassForWrite(ctx, auth, id, passScopeOf(c));
      const run = async () => {
        await resendEmail(
          ctx,
          actorFor(c),
          id,
          body,
          scope,
          authority,
          undefined,
          undefined,
          steppedUpNow(c),
        );
        return { ok: true as const };
      };
      return idempotentJson(
        c,
        ctx,
        {
          orgId: pass.orgId,
          mode: modeOf(auth),
          principal: principalOf(auth),
          body: { id, ...body },
        },
        202,
        run,
      );
    },
  );
}
