import { egressFetch } from '../../connectors/lib/egress.ts';
import { connectors } from '../../connectors/registry.ts';
import {
  type AnyConnector,
  type ConnectorContext,
  ConnectorError,
  type ConnectorErrorCode,
} from '../../connectors/types.ts';
import { AppError } from '../../platform/errors.ts';
import { createSafeFetch, platformHostsOf } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getDeps, resolverOf } from './deps.ts';
import { filesPort } from './files-port.ts';
import { linkedPort } from './linked-port.ts';
import { accessToken } from './oauth-tokens.ts';
import { effectiveOnMissing } from './on-missing-policy.ts';
import type { ConnectionRow } from './repo.ts';
import { readConnectorSecrets, readPreviousWebhookSecret, readWebhookSecret } from './secrets.ts';

export interface Prepared {
  def: AnyConnector;
  cc: ConnectorContext<unknown, unknown>;
  intervalMs: number;
  maxConcurrency: number;
  requestsPerMinute: number;
}

export interface Failure {
  code: ConnectorErrorCode | 'INTERNAL' | 'CONNECTION_VOID_HOLD' | 'BACKFILL_INCOMPLETE';
  httpStatus: number | null;
  retryAfterMs: number | null;
  /** The connector said retrying cannot help. */
  permanent?: boolean;
}

/** Maps anything thrown while talking to an upstream to a stable code. Never carries upstream text. */
export function classify(error: unknown): Failure {
  if (error instanceof ConnectorError) {
    return {
      code: error.code,
      httpStatus: error.httpStatus ?? null,
      retryAfterMs: error.retryAfterMs ?? null,
      permanent: error.permanent,
    };
  }
  if (error instanceof AppError) {
    const code =
      error.code === 'TIMEOUT' ? 'TIMEOUT' : error.code === 'UNSAFE_URL' ? 'CONFIG' : 'UPSTREAM';
    return { code, httpStatus: null, retryAfterMs: null, permanent: false };
  }
  return { code: 'INTERNAL', httpStatus: null, retryAfterMs: null, permanent: false };
}

/** Decrypts secrets and builds the connector context. Throws ConnectorError('CONFIG') on bad stored data. */
export async function prepare(
  sctx: ServiceContext,
  conn: ConnectionRow,
  options: { signal?: AbortSignal; withLinked?: boolean; runId?: string } = {},
): Promise<Prepared> {
  const def = connectors.get(conn.connectorType);
  if (!def) throw new ConnectorError('CONFIG', { permanent: true });
  const rawConfig =
    conn.connectorVersion !== def.version && def.migrate
      ? def.migrate(conn.connectorVersion, conn.config)
      : conn.config;
  const config = def.configSchema.safeParse(rawConfig);
  if (!config.success) throw new ConnectorError('CONFIG', { permanent: true });
  let secrets: unknown;
  if (def.secretSchema) {
    const parsed = def.secretSchema.safeParse((await readConnectorSecrets(sctx, conn)) ?? {});
    if (!parsed.success) throw new ConnectorError('CONFIG', { permanent: true });
    secrets = parsed.data;
  }
  const webhookSecret = await readWebhookSecret(sctx, conn);
  const previousSecret = webhookSecret ? await readPreviousWebhookSecret(sctx, conn) : undefined;
  const timeoutMs = def.defaults.timeoutMs;
  const deps = getDeps();
  const safeFetch = createSafeFetch({
    platformHosts: platformHostsOf(sctx.env),
    timeoutMs,
    ...(def.defaults.maxResponseBytes ? { maxBytes: def.defaults.maxResponseBytes } : {}),
    ...(def.defaults.maxRedirects ? { maxRedirects: def.defaults.maxRedirects } : {}),
    resolver: resolverOf(deps, sctx),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
  const cc: ConnectorContext<unknown, unknown> = {
    connection: {
      id: conn.id,
      orgId: conn.orgId,
      generation: conn.generation,
      config: config.data,
    },
    secrets,
    ...(webhookSecret
      ? {
          webhookSecret,
          webhookSecrets: previousSecret ? [webhookSecret, previousSecret] : [webhookSecret],
        }
      : {}),
    now: () => sctx.clock.now(),
    ...(def.oauth
      ? {
          accessToken: (rejected?: string) =>
            accessToken(sctx, def, conn, rejected ? { rejected } : {}),
        }
      : {}),
    fetch: egressFetch(def, config.data, safeFetch),
    ...(def.capabilities.upload
      ? { files: filesPort(sctx, { orgId: conn.orgId, connectionId: conn.id }) }
      : {}),
    ...(options.withLinked !== false &&
    def.capabilities.read?.missingFromSnapshot &&
    effectiveOnMissing(conn) !== 'keep' &&
    (def.snapshotList?.(config.data) ?? true)
      ? {
          linked: linkedPort(sctx, {
            orgId: conn.orgId,
            connectionId: conn.id,
            includeFlagged: effectiveOnMissing(conn) === 'void',
          }),
        }
      : {}),
    ...(options.runId ? { runId: options.runId } : {}),
    signal: options.signal ?? AbortSignal.timeout(10 * 60_000),
    log: (event, data) => sctx.log.info(`connector.${event}`, { connectionId: conn.id, ...data }),
  };
  return {
    def,
    cc,
    intervalMs: (conn.intervalSeconds ?? def.defaults.intervalSeconds) * 1000,
    maxConcurrency: conn.maxConcurrency ?? def.defaults.maxConcurrency,
    requestsPerMinute: conn.requestsPerMinute ?? def.defaults.requestsPerMinute,
  };
}

/** Milliseconds to wait after `count` requests so the average stays within the per-minute budget. */
export function paceMs(count: number, requestsPerMinute: number): number {
  return Math.ceil((count * 60_000) / requestsPerMinute);
}
