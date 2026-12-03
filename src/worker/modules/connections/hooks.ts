import type { BackfillInput, HookState } from '../../../shared/contracts/connections-hooks.ts';
import { connectors } from '../../connectors/registry.ts';
import type { ConnectorDefinition } from '../../connectors/types.ts';
import type { Actor } from '../../platform/context.ts';
import { baseUrl } from '../../platform/env.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { ConnectionAuthority } from './access.ts';
import { syncNow } from './actions.ts';
import { bindUnregisterHooks } from './deps.ts';
import { webhookUrl } from './dto.ts';
import type { ConnectionRow } from './repo.ts';
import { getConnection } from './repo.ts';
import { deleteHooks, dueForRenewal, listHooks, replaceHooks } from './repo-hooks.ts';
import { prepare } from './runtime.ts';
import { auditActor, requireConnection } from './service.ts';

/** Hooks that expire within this are renewed by the minute hook. */
export const RENEW_AHEAD_MS = 24 * 3_600_000;
const RENEW_BATCH = 20;
/** The widest window one backfill may ask for. */
/** Earlier than this is a seconds value or a typo. */
const MIN_BACKFILL_MS = Date.UTC(2000, 0, 1);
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
  if (previous.length) await def.unregisterWebhooks?.(prep.cc, previous);
  const hooks = (await def.registerWebhooks?.(prep.cc, url)) ?? [];
  await replaceHooks(ctx.env.DB, {
    orgId: conn.orgId,
    connectionId: conn.id,
    hooks,
    ids: () => ctx.ids.id(),
    now: ctx.clock.now(),
    renewed: false,
  });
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
  let next: Awaited<ReturnType<typeof listHooks>>;
  if (def.renewWebhooks) next = await def.renewWebhooks(prep.cc, hooks);
  else {
    await def.unregisterWebhooks?.(prep.cc, hooks);
    next = await def.registerWebhooks(prep.cc, `${baseUrl(ctx.env)}/hooks/connections/${conn.id}`);
  }
  await replaceHooks(ctx.env.DB, {
    orgId: conn.orgId,
    connectionId: conn.id,
    hooks: next,
    ids: () => ctx.ids.id(),
    now: ctx.clock.now(),
    renewed: true,
  });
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
 * Replays a window through the sync engine: one run of its own (trigger `backfill`), chained at the
 * engine's per-instance write budget (`WRITE_BUDGET_PER_INSTANCE`) and its hand-off limit. Every
 * pull of the run carries the window as `{ since: from, until: to }` (ms, `to` exclusive), and
 * the run neither reads nor moves the connection's cursor or schedule. A connection has one open run:
 * the same window again while it runs returns that run, anything else gets a 409.
 */
export async function backfill(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  window: BackfillInput,
  authority?: ConnectionAuthority,
): Promise<{ runId: string; workflowInstanceId: string }> {
  const conn = await requireConnection(ctx, id);
  const def = connectors.get(conn.connectorType);
  if (!def?.capabilities.read?.window || !(def.hasList?.(conn.config) ?? true))
    throw new ValidationError(
      "This connector can't backfill a date range.",
      [],
      'BACKFILL_UNSUPPORTED',
    );
  if (window.from < MIN_BACKFILL_MS)
    throw new ValidationError(
      'The window starts before 2000. Use milliseconds since the epoch.',
      [],
      'BACKFILL_WINDOW',
    );
  if (window.to - window.from > MAX_BACKFILL_MS || window.to > ctx.clock.now() + 60_000)
    throw new ValidationError(
      'Choose a window of at most a year that has ended.',
      [],
      'BACKFILL_WINDOW',
    );
  const started = await syncNow(ctx, actor, id, authority, undefined, undefined, {
    since: window.from,
    until: window.to,
  });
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
