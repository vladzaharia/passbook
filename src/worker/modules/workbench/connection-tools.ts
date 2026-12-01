import type { ToolDelivery } from '../../../shared/contracts/workbench-connection-tools.ts';
import { connectors } from '../../connectors/registry.ts';
import type { Actor } from '../../platform/context.ts';
import { AppError, BadRequestError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { findLinks } from '../connections/links.ts';
import { opDto, retryConnectionOp } from '../connections/ops-api.ts';
import { getConnection } from '../connections/repo.ts';
import { listConnections } from '../connections/repo-list.ts';
import { listOps } from '../connections/repo-ops-queue.ts';
import { readWebhookSecret } from '../connections/secrets.ts';
import { pinWebhookKeyContext } from '../connections/webhook-key-context.ts';
import { receiveWebhook } from '../connections/webhooks.ts';
import { signHeaders, verifierOf } from './connection-tools-sign.ts';

const PAGE = 50;
const notFound = () => new NotFoundError('Connection not found.', 'CONNECTION_NOT_FOUND');

/** The org's stored connections, as the tools offer them. */
export async function toolConnections(ctx: ServiceContext, orgId: string) {
  const rows = await listConnections(ctx.env.DB, { orgId, limit: 60 });
  return rows
    .map((c) => ({
      id: c.id,
      name: c.name,
      webhook: c.enabled && (c.mode === 'webhook' || c.mode === 'hybrid') && verifierOf(c) !== null,
      oauth: connectors.get(c.connectorType)?.capabilities.auth === 'oauth2',
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A connection of the token's own organization; any other looks missing. */
export async function ownedConnection(ctx: ServiceContext, orgId: string, id: string) {
  const conn = await getConnection(ctx.env.DB, id);
  if (!conn || conn.orgId !== orgId) throw notFound();
  return conn;
}

const refOf = (payload: unknown, fallback: string): string => {
  const id = (payload as { id?: unknown } | null)?.id;
  return typeof id === 'string' || typeof id === 'number' ? `#${id}` : fallback;
};

/**
 * Posts the payload to the connection's own ingest handler in-process, signed with its stored
 * secret (or a wrong one). The answer is the handler's; nothing leaves the Worker.
 */
export async function sendSample(
  ctx: ServiceContext,
  orgId: string,
  input: { connection: string; event: string; payload: string; sign: boolean },
): Promise<ToolDelivery> {
  const conn = await ownedConnection(ctx, orgId, input.connection);
  const verifier = verifierOf(conn);
  if (!verifier || (conn.mode !== 'webhook' && conn.mode !== 'hybrid')) {
    throw new BadRequestError('This connection takes no webhooks.', 'NO_WEBHOOK');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.payload);
  } catch {
    throw new BadRequestError('The payload is not valid JSON.', 'WEBHOOK_PAYLOAD');
  }
  const pinned = pinWebhookKeyContext(ctx);
  const stored = await readWebhookSecret(pinned, conn);
  if (!stored) throw new BadRequestError('This connection has no webhook secret.', 'NO_WEBHOOK');
  const started = ctx.clock.now();
  const headers = await signHeaders(
    conn,
    verifier,
    input.sign ? stored : `${stored}-wrong`,
    input.payload,
    started,
  );
  const req = new Request(`https://workbench.invalid/hooks/connections/${conn.id}`, {
    method: 'POST',
    headers,
    body: input.payload,
  });
  let status = 202;
  let code: string | null = null;
  let message: string | null = null;
  try {
    await receiveWebhook(ctx, conn.id, req);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    status = error.status;
    code = error.code;
    message = error.message;
  }
  const id = ctx.ids.id();
  return {
    id,
    connection: conn.id,
    event: input.event,
    ref: refOf(parsed, `#${id.slice(-4)}`),
    payload: input.payload,
    status,
    accepted: status < 300,
    code,
    message,
    signed: input.sign,
    receivedAt: started,
    durationMs: Math.max(0, ctx.clock.now() - started),
  };
}

/** A past delivery sent again, correctly signed. */
export const replayDelivery = (
  ctx: ServiceContext,
  orgId: string,
  input: { connection: string; event: string; payload: string },
) => sendSample(ctx, orgId, { ...input, sign: true });

export async function connectionLinks(ctx: ServiceContext, orgId: string, id: string) {
  await ownedConnection(ctx, orgId, id);
  return (await findLinks(ctx, orgId, { connectionId: id }, { limit: PAGE })).items;
}

export async function connectionOps(ctx: ServiceContext, orgId: string, id: string) {
  await ownedConnection(ctx, orgId, id);
  return (await listOps(ctx.env.DB, orgId, id, {}, PAGE)).map(opDto);
}

/** The admin retry: same rules, same audit. */
export async function retryOp(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  id: string,
  opId: string,
) {
  await ownedConnection(ctx, orgId, id);
  return retryConnectionOp(ctx, actor, id, opId);
}
