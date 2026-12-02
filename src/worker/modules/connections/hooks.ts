import type { BackfillInput, HookState } from '../../../shared/contracts/connections-hooks.ts';
import { connectors } from '../../connectors/registry.ts';
import type { ConnectorDefinition, HookRegistration, ManagedHook } from '../../connectors/types.ts';
import type { Actor } from '../../platform/context.ts';
import { baseUrl } from '../../platform/env.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { ConnectionAuthority } from './access.ts';
import { syncNow } from './actions.ts';
import { bindUnregisterHooks } from './deps.ts';
import { webhookUrl } from './dto.ts';
import { isArmed } from './issuing.ts';
import type { ConnectionRow } from './repo.ts';
import { getConnection, patchConnection } from './repo.ts';
import { deleteHooks, dueForRenewal, listHooks, replaceHooks } from './repo-hooks.ts';
import { prepare } from './runtime.ts';
import { dropCredentials, overlapPatch, storeCredential } from './secrets.ts';
import { auditActor, requireConnection } from './service.ts';

/** Hooks that expire within this are renewed by the minute hook. */
export const RENEW_AHEAD_MS = 24 * 3_600_000;
const RENEW_BATCH = 20;
/** The widest window one backfill may ask for. */
export const MAX_BACKFILL_MS = 366 * 24 * 3_600_000;

const isManaged = (def: ConnectorDefinition | undefined): def is ConnectorDefinition =>
  def?.capabilities.inbound?.webhook === 'managed';

function managed(conn: ConnectionRow): ConnectorDefinition {
  const def = connectors.get(conn.connectorType);
  if (!isManaged(def) || !def.registerWebhooks || !def.unregisterWebhooks)
    throw new ValidationError(
      'This connector does not manage vendor webhooks.',
      [],
      'HOOKS_UNSUPPORTED',
    );
  return def;
}

const stateOf = (hooks: readonly { expiresAt: number | null }[]): HookState => {
  const expiries = hooks.flatMap((h) => (h.expiresAt === null ? [] : [h.expiresAt]));
  return { registered: hooks.length, expiresAt: expiries.length ? Math.min(...expiries) : null };
};

/** How long the replaced signing secret keeps verifying, so deliveries the vendor signed before it switched still land. */
const SECRET_OVERLAP_SECONDS = 600;

/**
 * Makes `reg` the connection's hooks, break after make: the new hooks and their signing secret are
 * stored first, and only then are the previous hooks removed at the vendor. The secret goes to the
 * webhook credential and nowhere else. A failure after the vendor created the endpoints removes
 * them again (best effort) and rethrows.
 */
async function adopt(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  conn: ConnectionRow,
  cc: Parameters<NonNullable<ConnectorDefinition['unregisterWebhooks']>>[0],
  reg: HookRegistration,
  previous: readonly ManagedHook[],
  renewed: boolean,
): Promise<void> {
  const now = ctx.clock.now();
  const kept = new Set(previous.map((h) => h.id));
  const created = reg.hooks.filter((h) => !kept.has(h.id));
  let credentialId: string | null = null;
  try {
    if (reg.signingSecret) {
      credentialId = await storeCredential(
        ctx,
        { orgId: conn.orgId, kind: 'webhook', value: reg.signingSecret, createdBy: null },
        'system',
      );
      const updated = await patchConnection(
        ctx,
        conn.id,
        {
          webhookCredentialId: credentialId,
          webhookSecretFp: null,
          ...overlapPatch(conn, SECRET_OVERLAP_SECONDS, now),
          updatedAt: now,
        },
        {
          actor: {
            orgId: conn.orgId,
            authority: undefined,
            issuing: await isArmed(ctx.env.DB, conn),
          },
          generation: conn.generation,
        },
      );
      if (!updated)
        throw new ConflictError('The connection changed. Reload and retry.', 'CONNECTION_CONFLICT');
    }
    await replaceHooks(ctx.env.DB, {
      orgId: conn.orgId,
      connectionId: conn.id,
      hooks: reg.hooks,
      ids: () => ctx.ids.id(),
      now,
      renewed,
    });
  } catch (error) {
    await dropCredentials(ctx, [credentialId]);
    if (created.length) {
      try {
        await def.unregisterWebhooks?.(cc, created);
      } catch {
        // Logged below with the same code; the vendor endpoint may remain.
      }
      ctx.log.error('connection.hook.orphan', {
        connectionId: conn.id,
        code: 'CONNECTION_HOOK_ORPHAN',
        hooks: created.length,
      });
    }
    throw error;
  }
  if (credentialId) await dropCredentials(ctx, [conn.webhookPrevCredentialId]);
  const next = new Set(reg.hooks.map((h) => h.id));
  const stale = previous.filter((h) => !next.has(h.id));
  if (!stale.length) return;
  try {
    await def.unregisterWebhooks?.(cc, stale);
  } catch (error) {
    ctx.log.warn('connection.hook.unregister_old_failed', {
      connectionId: conn.id,
      code: 'CONNECTION_HOOK_OLD_REMAINS',
      error,
    });
  }
}

/** Registers the connector's vendor hooks, replacing any it registered before. Live connections only: the callback URL is the live one. */
export async function registerHooks(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<HookState> {
  const conn = await requireConnection(ctx, id);
  const def = managed(conn);
  const url = webhookUrl(ctx.env, conn);
  if (!url)
    throw new ConflictError(
      'Set the connection to webhook mode first.',
      'HOOKS_NEEDS_WEBHOOK_MODE',
    );
  const previous = await listHooks(ctx.env.DB, conn.orgId, conn.id);
  const prep = await prepare(ctx, conn);
  const reg = (await def.registerWebhooks?.(prep.cc, url)) ?? { hooks: [] };
  await adopt(ctx, def, conn, prep.cc, reg, previous, false);
  const { hooks } = reg;
  await recordAudit(ctx, {
    orgId: conn.orgId,
    ...auditActor(actor),
    action: 'connection.hooks.register',
    targetType: 'connection',
    targetId: conn.id,
    detail: { hooks: hooks.length },
  });
  return stateOf(hooks);
}

/** Removes the vendor hooks and forgets them. A vendor refusal keeps the rows so the call can be repeated. */
export async function unregisterConnectionHooks(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  conn: ConnectionRow,
): Promise<void> {
  if (!isManaged(def) || !def.unregisterWebhooks) return;
  const hooks = await listHooks(ctx.env.DB, conn.orgId, conn.id);
  if (!hooks.length) return;
  const prep = await prepare(ctx, conn);
  await def.unregisterWebhooks(prep.cc, hooks);
  await deleteHooks(ctx.env.DB, conn.orgId, conn.id);
}

export async function unregisterHooks(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<HookState> {
  const conn = await requireConnection(ctx, id);
  const def = managed(conn);
  await unregisterConnectionHooks(ctx, def, conn);
  await recordAudit(ctx, {
    orgId: conn.orgId,
    ...auditActor(actor),
    action: 'connection.hooks.unregister',
    targetType: 'connection',
    targetId: conn.id,
  });
  return { registered: 0, expiresAt: null };
}

/** Renews what the vendor expires soon; a connector without `renewWebhooks` registers afresh. */
export async function renewConnectionHooks(
  ctx: ServiceContext,
  conn: ConnectionRow,
): Promise<void> {
  const def = connectors.get(conn.connectorType);
  if (!isManaged(def) || !def.registerWebhooks) return;
  const hooks = await listHooks(ctx.env.DB, conn.orgId, conn.id);
  if (!hooks.length) return;
  const prep = await prepare(ctx, conn);
  const reg = def.renewWebhooks
    ? await def.renewWebhooks(prep.cc, hooks)
    : await def.registerWebhooks(prep.cc, `${baseUrl(ctx.env)}/hooks/connections/${conn.id}`);
  await adopt(ctx, def, conn, prep.cc, reg, hooks, true);
}

/** Minute hook `connections.hooks_renew`. */
export async function renewDueHooks(ctx: ServiceContext): Promise<void> {
  for (const { connectionId } of await dueForRenewal(
    ctx.env.DB,
    ctx.clock.now() + RENEW_AHEAD_MS,
    RENEW_BATCH,
  )) {
    const conn = await getConnection(ctx.env.DB, connectionId);
    if (!conn) continue;
    try {
      await renewConnectionHooks(ctx, conn);
    } catch {
      ctx.log.warn('connection.hooks.renew_failed', {
        connectionId,
        code: 'HOOKS_RENEW_FAILED',
      });
    }
  }
}

/**
 * Replays a window through the sync engine: one admin run of its own, so it is chained at the
 * engine's per-instance write budget (`WRITE_BUDGET_PER_INSTANCE`) and its hand-off limit.
 */
export async function backfill(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  window: BackfillInput,
  authority?: ConnectionAuthority,
): Promise<{ runId: string; workflowInstanceId: string }> {
  const conn = await requireConnection(ctx, id);
  if (!connectors.get(conn.connectorType)?.capabilities.read?.list)
    throw new ValidationError('This connector cannot list records.', [], 'BACKFILL_UNSUPPORTED');
  if (window.to - window.from > MAX_BACKFILL_MS || window.to > ctx.clock.now() + 60_000)
    throw new ValidationError(
      'Choose a window of at most a year that has begun.',
      [],
      'BACKFILL_WINDOW',
    );
  const started = await syncNow(ctx, actor, id, authority, `backfill:${window.from}:${window.to}`);
  await recordAudit(ctx, {
    orgId: conn.orgId,
    ...auditActor(actor),
    action: 'connection.backfill',
    targetType: 'connection',
    targetId: id,
    detail: { from: window.from, to: window.to },
  });
  return started;
}

bindUnregisterHooks(unregisterConnectionHooks);
