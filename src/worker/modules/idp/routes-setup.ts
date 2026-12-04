import type { Context } from 'hono';
import {
  RevokeScimSchema,
  RotateScimSchema,
  SetupStatusSchema,
  StartSetupSchema,
} from '../../../shared/contracts/idp-setup.ts';
import { StartedOperationSchema } from '../../../shared/contracts/operations.ts';
import type { AppBindings } from '../../platform/context.ts';
import { idempotencyKeyHeader } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { ownUse } from '../../platform/router-scope.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { callerOf, startRotate, startSetup } from './ops-start.ts';
import { retireActiveScimToken } from './scim-tokens.ts';
import { readSetup } from './setup-read.ts';

const TAG = 'polaris setup';
/** A platform admin signed in with Polaris ID recently, or a Platform key: `platform:settings` writes. */
const WRITE = {
  platform: 'platform:settings',
  // A Platform key may run both: it never meets a step-up (the mint was it) and only tightens PassBook's own app.
  key: true,
  signIn: 'oidc',
  stepUp: { maxAgeSec: STEP_UP_SECONDS },
} as const;

/**
 * A Platform key sets up Polaris ID only where it cannot touch the sign-up policy: a preview, or a live run of named
 * items without `signup_settings` and with no accepted lockout. Anything else, or a body it cannot read, needs a person.
 */
const keyNeedsPerson = async (c: Context<AppBindings>, body: Record<string, unknown> | null) => {
  // No body at all is the default preview; a body that did not parse is refused.
  if (!body)
    return c.req.header('content-length') !== undefined && c.req.header('content-length') !== '0';
  // The schema's default is a preview.
  if (body.dryRun === undefined || body.dryRun === true) return false;
  const items = body.items;
  return !(
    body.dryRun === false &&
    body.acceptUnverified === undefined &&
    Array.isArray(items) &&
    items.length > 0 &&
    !items.includes('signup_settings')
  );
};
const SETUP_WRITE = { ...WRITE, key: { unless: keyNeedsPerson } } as const;

/** Mount at /api/v1/platform. */
export const idpSetupRoutes = createRouter();
ownUse(idpSetupRoutes, async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});

register(
  idpSetupRoutes,
  TAG,
  {
    method: 'get',
    path: '/idp/setup',
    summary:
      'What Polaris ID setup has done and what is left: each item is done, needed (`after:<item>` waits for another) or blocked with a reason. Costs one Polaris ID read.',
    operationId: 'polaris-setup.getPlatformIdpSetup',
    response: SetupStatusSchema,
    // §3.5: `platform:status` for a session and for a key alike.
    auth: { platform: 'platform:status', key: true },
  },
  async (c) => c.json(await readSetup(serviceContext(c))),
);

register(
  idpSetupRoutes,
  TAG,
  {
    method: 'post',
    path: '/idp/setup',
    summary:
      'Set up Polaris ID: sign-up policy (this can change who may sign up and require verified email, locking out unverified accounts), groups, the PassBook app and the SCIM connection. A Platform key may only preview, or run named items other than `signup_settings` without `acceptUnverified`; it never renames a group, so the `groups` step is left to a person while a rename is planned. A dry run unless `dryRun` is false; a dry run writes nothing. Stops at the first blocked item. Answers 202 with an operation (`idp.setup`).',
    operationId: 'polaris-setup.postPlatformIdpSetup',
    body: StartSetupSchema,
    bodyOptional: true,
    status: 202,
    response: StartedOperationSchema,
    auth: SETUP_WRITE,
  },
  async (c) => {
    const caller = callerOf(c, 'platform:settings');
    const operation = await startSetup(
      serviceContext(c),
      caller,
      // An empty body skips validation: parse again so the default stays a dry run.
      StartSetupSchema.parse(c.req.valid('json') ?? {}),
      idempotencyKeyHeader(c.req.header('idempotency-key')),
    );
    c.header('location', `/api/v1/operations/${operation.id}`);
    return c.json({ operation }, 202);
  },
);

register(
  idpSetupRoutes,
  TAG,
  {
    method: 'post',
    path: '/idp/scim-token/rotate',
    summary:
      'Replace the SCIM token: Polaris ID gets the new one first, then PassBook switches, with no gap. A dry run unless `dryRun` is false. Answers 202 with an operation (`idp.scim_rotate`).',
    operationId: 'polaris-setup.postPlatformIdpScimTokenRotate',
    body: RotateScimSchema,
    bodyOptional: true,
    status: 202,
    response: StartedOperationSchema,
    auth: WRITE,
  },
  async (c) => {
    const caller = callerOf(c, 'platform:settings');
    const operation = await startRotate(
      serviceContext(c),
      caller,
      RotateScimSchema.parse(c.req.valid('json') ?? {}).dryRun,
      idempotencyKeyHeader(c.req.header('idempotency-key')),
    );
    c.header('location', `/api/v1/operations/${operation.id}`);
    return c.json({ operation }, 202);
  },
);

register(
  idpSetupRoutes,
  TAG,
  {
    method: 'post',
    path: '/idp/scim-token/revoke',
    summary:
      'Emergency stop: retire the active SCIM token now. A person signed in with Polaris ID only, never a key. Rotate afterwards to give Polaris ID a new one.',
    operationId: 'polaris-setup.postPlatformIdpScimTokenRevoke',
    response: RevokeScimSchema,
    auth: {
      platform: 'platform:settings',
      signIn: 'oidc',
      stepUp: { maxAgeSec: STEP_UP_SECONDS },
    },
  },
  async (c) => {
    const { actor } = callerOf(c, 'platform:settings');
    return c.json({ revoked: await retireActiveScimToken(serviceContext(c), actor) });
  },
);
