import type { Context } from 'hono';
import type { StartSetup } from '../../../shared/contracts/idp-setup.ts';
import type { OperationDto } from '../../../shared/contracts/operations.ts';
import { type Actor, platformActorOf } from '../../platform/actor.ts';
import type { PlatformScope } from '../../platform/api-scopes.ts';
import type { AppBindings } from '../../platform/context.ts';
import {
  AppError,
  ConflictError,
  UnauthenticatedError,
  UnavailableError,
} from '../../platform/errors.ts';
import { principalOf } from '../../platform/idempotency.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { toDto } from '../operations/dto.ts';
import { sendOperationRun } from '../operations/jobs.ts';
import { rowById } from '../operations/repo.ts';
import { operationIdFor, startOperationOnce } from '../operations/start.ts';
import { requireUser } from '../users/service.ts';
import { bindingActorOf } from './actor.ts';
import { idpClient, idpConfigured } from './client.ts';
import { desiredState } from './desired.ts';
import { IDP_UNAVAILABLE_MESSAGE } from './errors.ts';
import { restoreTarget } from './ops-runs.ts';
import { latchedAt } from './repo-scim.ts';
import { statesOfUser } from './repo-state.ts';
import { BREAKER_KEY, BREAKER_LATCH_MS } from './scim-effects.ts';
import { setupTarget } from './setup-run.ts';
import { ensureSignup, unverifiedError } from './setup-signup.ts';
import { rotateTarget } from './setup-token.ts';
import type { WritableRole } from './types.ts';

/** Who starts an operation: the actor, and the principal an idempotency key is scoped to. */
export interface Caller {
  actor: Actor;
  principal: string;
}

export function callerOf(c: Context<AppBindings>, scope?: PlatformScope): Caller {
  const auth = c.var.auth;
  if (!auth) throw new UnauthenticatedError();
  const actor = platformActorOf(c, scope ? { scope } : {});
  return { actor, principal: principalOf(auth) };
}

type Spec = {
  kind:
    | 'idp.check'
    | 'idp.dry_run'
    | 'idp.restore'
    | 'idp.breaker_clear'
    | 'idp.offboard'
    | 'idp.setup'
    | 'idp.scim_rotate';
  target?: { type: string; id: string };
  subject?: Record<string, string>;
  idempotencyKey: string | undefined;
  /** The audit row for the start: who did it, to what. `null`: a preview writes none. */
  audit: {
    action: string;
    targetType: string;
    targetId: string;
    detail?: Record<string, unknown>;
  } | null;
};

/**
 * The operation an earlier start with this key made, answered before any state check: a replay after the hold
 * or latch is gone still gets its operation. The key is the caller's for one target: another one is a 409.
 */
async function replayOf(
  ctx: ServiceContext,
  id: string,
  kind: Spec['kind'],
  target: Spec['target'],
): Promise<OperationDto | null> {
  const row = await rowById(ctx.env.DB, id);
  if (!row) return null;
  const op = toDto(row);
  if (
    op.kind !== kind ||
    (target && (op.target?.type !== target.type || op.target.id !== target.id))
  )
    throw new AppError('IDEMPOTENCY_KEY_REUSED', 422, 'This key was used for a different request.');
  return op;
}

/** A replay answered before any state check. */
export async function replay(
  ctx: ServiceContext,
  caller: Caller,
  kind: Spec['kind'],
  key: string | undefined,
  target?: Spec['target'],
): Promise<OperationDto | null> {
  return key
    ? replayOf(ctx, await operationIdFor(caller.principal, kind, key), kind, target)
    : null;
}

/**
 * Starts a Polaris ID operation, queued; `operation.run` does the work. A repeat with the same key answers the
 * first operation; a second start while one is active answers 409 naming it. Platform admins only (the route).
 */
export async function startIdpOp(
  ctx: ServiceContext,
  { actor, principal }: Caller,
  spec: Spec,
): Promise<OperationDto> {
  const id = spec.idempotencyKey
    ? await operationIdFor(principal, spec.kind, spec.idempotencyKey)
    : ctx.ids.id();
  const known = await replayOf(ctx, id, spec.kind, spec.target);
  if (known) return known;
  const { operation, created } = await startOperationOnce(ctx, {
    id,
    kind: spec.kind,
    actor: { type: actor.actorType, id: actor.actorId },
    ...(spec.target ? { target: spec.target } : {}),
    ...(spec.subject ? { subject: spec.subject } : {}),
  });
  if (!created) return operation;
  if (spec.audit)
    await recordAudit(ctx, {
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: spec.audit.action,
      targetType: spec.audit.targetType,
      targetId: spec.audit.targetId,
      detail: spec.audit.detail ?? { operationId: operation.id },
    });
  await sendOperationRun(ctx, operation.id, operation.attempt);
  return operation;
}

export const limited = (ctx: ServiceContext, { actor }: Caller) =>
  enforceRateLimit(ctx.env, 'RL_REFRESH', `RL_REFRESH:idp-ops:${actor.actorId}`);

export function needBinding(ctx: ServiceContext): void {
  if (!idpConfigured(ctx.env))
    throw new UnavailableError(IDP_UNAVAILABLE_MESSAGE, 'IDP_UNAVAILABLE');
}

/** Check now, or a dry run (`dryRun`): one reconcile of every group. */
export async function startCheck(
  ctx: ServiceContext,
  caller: Caller,
  dryRun: boolean,
  idempotencyKey: string | undefined,
): Promise<OperationDto> {
  const kind = dryRun ? 'idp.dry_run' : 'idp.check';
  const again = await replay(ctx, caller, kind, idempotencyKey);
  if (again) return again;
  needBinding(ctx);
  await limited(ctx, caller);
  return startIdpOp(ctx, caller, {
    kind: dryRun ? 'idp.dry_run' : 'idp.check',
    idempotencyKey,
    audit: { action: dryRun ? 'idp.dry_run' : 'idp.check', targetType: 'idp', targetId: 'sync' },
  });
}

/** Restore a role the owner paused in Polaris ID. 409 when it is not paused. */
export async function startRestore(
  ctx: ServiceContext,
  caller: Caller,
  userId: string,
  role: WritableRole,
  idempotencyKey: string | undefined,
): Promise<OperationDto> {
  const target = restoreTarget(userId, role);
  const again = await replay(ctx, caller, 'idp.restore', idempotencyKey, target);
  if (again) return again;
  needBinding(ctx);
  await requireUser(ctx, userId);
  const heldRow = (await statesOfUser(ctx.env.DB, userId)).find(
    (s) => s.target === role && s.held_at,
  );
  if (!heldRow) throw new ConflictError('This role is not paused.', 'IDP_NOT_HELD');
  // The pause is the owner's "no": it stays for a user who is off or a role nothing wants.
  if (!(await desiredState(ctx.env.DB, heldRow.subject, ctx.clock.now())).targets.has(role))
    throw new ConflictError('Nothing wants this role now.', 'IDP_NOT_WANTED');
  await limited(ctx, caller);
  return startIdpOp(ctx, caller, {
    kind: 'idp.restore',
    target,
    subject: { userId, role },
    idempotencyKey,
    audit: { action: 'idp.restore', targetType: 'user', targetId: userId },
  });
}

/** Clear the SCIM breaker. 409 when it is not tripped. */
export async function startBreakerClear(
  ctx: ServiceContext,
  caller: Caller,
  idempotencyKey: string | undefined,
): Promise<OperationDto> {
  const again = await replay(ctx, caller, 'idp.breaker_clear', idempotencyKey);
  if (again) return again;
  const trippedAt = await latchedAt(ctx.env.DB, BREAKER_KEY, ctx.clock.now(), BREAKER_LATCH_MS);
  if (trippedAt === null)
    throw new ConflictError('The SCIM breaker is not tripped.', 'IDP_BREAKER_CLOSED');
  await limited(ctx, caller);
  return startIdpOp(ctx, caller, {
    kind: 'idp.breaker_clear',
    // The trip the admin saw: the run clears that one, never a later one.
    target: { type: 'scim_breaker', id: String(trippedAt) },
    idempotencyKey,
    audit: { action: 'idp.breaker_clear', targetType: 'idp', targetId: 'scim_breaker' },
  });
}

/**
 * A live setup that would require email verification refuses to start until the caller accepts the accounts it
 * locks out: the page asks with the count, and sends that count back. A preview call costs a read, never a write.
 */
async function confirmLockout(
  ctx: ServiceContext,
  caller: Caller,
  body: StartSetup,
): Promise<void> {
  const acts = !body.items || body.items.includes('signup_settings');
  if (body.dryRun || !acts) return;
  try {
    const rpc = idpClient(ctx.env, ctx.log);
    const s = (await rpc.health()).signup;
    // Already at the target: nothing to lock out, and no second read.
    if (s?.allowUserSignups === 'withToken' && s.emailVerification === 'required') return;
    const result = await ensureSignup(rpc, {
      ref: `setup-check-${ctx.requestId ?? ctx.ids.id()}`,
      reason: 'setup',
      actor: bindingActorOf(caller.actor),
      dryRun: true,
    });
    // An owner step is the run's to report.
    if (!('owner' in result) && result.unverifiedUsers > (body.acceptUnverified ?? 0))
      throw unverifiedError(result.unverifiedUsers);
  } catch (error) {
    if (!(error instanceof AppError) || error.code === 'IDP_SETUP_UNVERIFIED') throw error;
    // A binding that is paused or unreachable fails the run with its own words: it reads again.
    ctx.log.warn('idp.setup.preflight_failed', { code: error.code });
  }
}

/**
 * Set up Polaris ID, or preview it: a dry run unless `dryRun` is false, and a preview writes nothing, audit
 * included. The run's choices ride in the target, so a replay with another body is a different request.
 */
export async function startSetup(
  ctx: ServiceContext,
  caller: Caller,
  body: StartSetup,
  idempotencyKey: string | undefined,
): Promise<OperationDto> {
  const target = setupTarget(body.dryRun, body.items, body.acceptUnverified);
  const again = await replay(ctx, caller, 'idp.setup', idempotencyKey, target);
  if (again) return again;
  needBinding(ctx);
  await limited(ctx, caller);
  await confirmLockout(ctx, caller, body);
  return startIdpOp(ctx, caller, {
    kind: 'idp.setup',
    target,
    idempotencyKey,
    audit: body.dryRun
      ? null
      : { action: 'idp.setup', targetType: 'idp', targetId: 'setup', detail: { dryRun: false } },
  });
}

/** Rotate the SCIM token, or preview it. */
export async function startRotate(
  ctx: ServiceContext,
  caller: Caller,
  dryRun: boolean,
  idempotencyKey: string | undefined,
): Promise<OperationDto> {
  const target = rotateTarget(dryRun);
  const again = await replay(ctx, caller, 'idp.scim_rotate', idempotencyKey, target);
  if (again) return again;
  needBinding(ctx);
  await limited(ctx, caller);
  return startIdpOp(ctx, caller, {
    kind: 'idp.scim_rotate',
    target,
    idempotencyKey,
    audit: dryRun
      ? null
      : {
          action: 'idp.scim_rotate',
          targetType: 'idp',
          targetId: 'scim_token',
          detail: { dryRun: false },
        },
  });
}
