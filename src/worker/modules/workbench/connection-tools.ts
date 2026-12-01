import type { LinkDto } from '../../../shared/contracts/connections-links.ts';
import type { OpDto } from '../../../shared/contracts/connections-ops.ts';
import type {
  OAUTH_OUTCOMES,
  OAuthRun,
  ToolDelivery,
} from '../../../shared/contracts/workbench-connection-tools.ts';
import { signWebhook, verifySignedRequest } from '../../connectors/lib/hmac.ts';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER } from '../../connectors/lib/inbound-headers.ts';
import { connectors } from '../../connectors/registry.ts';
import { BadRequestError, NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const HOUR_MS = 3_600_000;

/** Test twins of the connectors. The mock provider stands in for any one's OAuth. Nothing here reads a stored connection. */
export function toolConnections() {
  return connectors
    .list()
    .map((d) => ({
      id: d.type,
      name: `${d.displayName} (Test)`,
      webhook: (d.capabilities.inbound?.webhook ?? 'none') !== 'none',
      oauth: true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 60);
}

function requireTwin(connection: string) {
  const twin = toolConnections().find((c) => c.id === connection);
  if (!twin) throw new NotFoundError('Connection not found.', 'CONNECTION_NOT_FOUND');
  return twin;
}

/** A per-org, per-connection secret that only signs these samples; nothing else trusts it. */
const secretOf = (orgId: string, connection: string) =>
  sha256Hex(`workbench-sample:${orgId}:${connection}`);

const refOf = (payload: unknown, fallback: string): string => {
  const id = (payload as { id?: unknown } | null)?.id;
  return typeof id === 'string' || typeof id === 'number' ? `#${id}` : fallback;
};

/**
 * Signs the payload with the connection's sample secret (or a wrong one) and runs it through the
 * custom scheme's real verifier. Nothing is stored or queued.
 */
export async function sendSample(
  ctx: ServiceContext,
  orgId: string,
  input: { connection: string; event: string; payload: string; sign: boolean },
): Promise<ToolDelivery> {
  const twin = requireTwin(input.connection);
  if (!twin.webhook) throw new BadRequestError('This connector takes no webhooks.', 'NO_WEBHOOK');
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.payload);
  } catch {
    throw new BadRequestError('The payload is not valid JSON.', 'WEBHOOK_PAYLOAD');
  }
  const started = ctx.clock.now();
  const secret = await secretOf(orgId, twin.id);
  const timestamp = Math.floor(started / 1000);
  const signature = await signWebhook(
    input.sign ? secret : `${secret}-wrong`,
    timestamp,
    input.payload,
  );
  const req = new Request('https://sample.invalid/hook', {
    method: 'POST',
    headers: { [SIGNATURE_HEADER]: signature, [TIMESTAMP_HEADER]: String(timestamp) },
    body: input.payload,
  });
  let accepted = true;
  let code: string | null = null;
  let status = 202;
  try {
    await verifySignedRequest(req, { secrets: [secret], now: started });
  } catch {
    accepted = false;
    code = 'WEBHOOK_SIGNATURE';
    status = 401;
  }
  const id = ctx.ids.id();
  return {
    id,
    connection: twin.id,
    event: input.event,
    ref: refOf(parsed, `#${id.slice(-4)}`),
    payload: input.payload,
    status,
    accepted,
    code,
    signed: input.sign,
    receivedAt: started,
    durationMs: Math.max(0, ctx.clock.now() - started),
  };
}

/** A past delivery sent again with a fresh, correct signature. */
export const replayDelivery = (
  ctx: ServiceContext,
  orgId: string,
  input: { connection: string; event: string; payload: string },
) => sendSample(ctx, orgId, { ...input, sign: true });

const LINK_NAMES = ['CUST_8K2L', 'CUST_4M9Q', 'ORD_1042'] as const;

/** Sample links: what the Links tab shows once a sync has bound records. */
export function sampleLinks(ctx: ServiceContext, connection: string): LinkDto[] {
  const twin = requireTwin(connection);
  const now = ctx.clock.now();
  return LINK_NAMES.map((externalId, i) => ({
    id: `${twin.id}-link-${i + 1}`.slice(-64),
    connectionId: twin.id.slice(0, 64),
    objectType: externalId.startsWith('ORD') ? 'order' : 'record',
    externalId,
    localId: `pass-${i + 1}`,
    role: i === 0 ? ('primary' as const) : ('secondary' as const),
    state: 'active' as const,
    createdAt: now - (i + 1) * HOUR_MS,
    updatedAt: now - i * HOUR_MS,
  }));
}

const op = (ctx: ServiceContext, twin: string, n: number, over: Partial<OpDto>): OpDto => {
  const now = ctx.clock.now();
  return {
    id: `${twin}-op-${n}`.slice(-64),
    connectionId: twin.slice(0, 64),
    passId: `pass-${n}`,
    objectType: 'record',
    kind: 'update',
    externalId: LINK_NAMES[n - 1] ?? null,
    state: 'done',
    attempts: 1,
    dueAt: null,
    lastErrorCode: null,
    createdAt: now - n * HOUR_MS,
    updatedAt: now - n * HOUR_MS + 60_000,
    ...over,
  };
};

/** Sample outbound ops: one done, one waiting, one that gave up. */
export function sampleOps(ctx: ServiceContext, connection: string): OpDto[] {
  const twin = requireTwin(connection).id;
  return [
    op(ctx, twin, 1, {}),
    op(ctx, twin, 2, {
      state: 'pending',
      attempts: 2,
      dueAt: ctx.clock.now() + 600_000,
      lastErrorCode: 'RATE_LIMITED',
    }),
    op(ctx, twin, 3, { state: 'dead', attempts: 5, lastErrorCode: 'AUTH' }),
  ];
}

/** Replays an op: it is due now, one more attempt in. */
export function retrySampleOp(ctx: ServiceContext, connection: string, opId: string): OpDto {
  const found = sampleOps(ctx, connection).find((o) => o.id === opId);
  if (!found) throw new NotFoundError('Operation not found.', 'OP_NOT_FOUND');
  return {
    ...found,
    state: 'pending',
    attempts: found.attempts + 1,
    dueAt: ctx.clock.now(),
    lastErrorCode: null,
    updatedAt: ctx.clock.now(),
  };
}

/** The mock provider's answer for one outcome: no network, no stored token. */
export function runOAuthMock(
  ctx: ServiceContext,
  connection: string,
  outcome: (typeof OAUTH_OUTCOMES)[number],
): OAuthRun {
  requireTwin(connection);
  const now = ctx.clock.now();
  const scopes = ['read', 'write'];
  const table: Record<typeof outcome, OAuthRun> = {
    grant: {
      outcome,
      state: 'connected',
      code: null,
      scopes,
      expiresAt: now + HOUR_MS,
      durationMs: 180,
    },
    refuse: {
      outcome,
      state: 'refused',
      code: 'access_denied',
      scopes: [],
      expiresAt: null,
      durationMs: 120,
    },
    expire: {
      outcome,
      state: 'expired',
      code: 'token_expired',
      scopes,
      expiresAt: now - 1000,
      durationMs: 150,
    },
    slow: {
      outcome,
      state: 'connected',
      code: null,
      scopes,
      expiresAt: now + HOUR_MS,
      durationMs: 4200,
    },
    error: {
      outcome,
      state: 'failed',
      code: 'server_error',
      scopes: [],
      expiresAt: null,
      durationMs: 90,
    },
  };
  return table[outcome];
}
