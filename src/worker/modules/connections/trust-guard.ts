import type { Context } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import { noteKeyRefused, reportDenied } from '../../platform/denied.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { createRouter } from '../../platform/openapi.ts';
import { peekBody, requireStepUp, STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';

type Router = ReturnType<typeof createRouter>;

// Credentials, the webhook secret, the upstream config and the mode (webhook mode generates a secret) change
// what a connection trusts and reaches; a name, mapping or schedule edit does not ask.
const TRUST_FIELDS = ['secrets', 'webhookSecret', 'overlapSeconds', 'config', 'mode'];
const touchesTrust = async (c: Parameters<typeof peekBody>[0]) => {
  const body = await peekBody(c);
  return TRUST_FIELDS.some((field) => field in body);
};

/**
 * A key has no step-up, so a call that changes trust asks for the credential scope instead: `connections:write`
 * alone edits names, mappings and schedules. A person is asked for the step-up.
 */
export function requireCredentialScope(when: (c: Context<AppBindings>) => Promise<boolean>) {
  return async (c: Context<AppBindings>, next: () => Promise<void>) => {
    const auth = c.var.auth;
    if (
      auth?.kind === 'api_key' &&
      !auth.scopes.includes('connections:credentials') &&
      (await when(c))
    ) {
      reportDenied(c, 'MISSING_SCOPE', auth);
      noteKeyRefused(c, {
        code: 'MISSING_SCOPE',
        keyId: auth.keyId,
        scope: 'connections:credentials',
      });
      throw new ForbiddenError(
        'This key needs the connections:credentials scope to change a connection secret or trust setting.',
        'CONNECTION_CREDENTIAL_SCOPE_REQUIRED',
      );
    }
    await next();
  };
}

export function registerConnectionTrustGuards(router: Router): void {
  // A new webhook secret is a credential: a recent sign-in, for a person (not a key).
  router.post('/:id/webhook-secret', requireStepUp(STEP_UP_SECONDS));
  router.post(
    '/:id/webhook-secret',
    requireCredentialScope(async () => true),
  );
  for (const [method, path] of [
    ['post', '/'],
    ['patch', '/:id'],
    // A probe that brings its own config or secrets reads through the stored credential: it asks what PATCH asks.
    ['post', '/:id/probe'],
  ] as const) {
    router[method](path, requireStepUp(STEP_UP_SECONDS, touchesTrust));
    router[method](path, requireCredentialScope(touchesTrust));
  }
}
