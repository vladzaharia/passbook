import type { z } from 'zod';
import type {
  ConnectionDetailSchema,
  ConnectionListQuerySchema,
} from '../../../shared/contracts/index.ts';
import { connectors } from '../../connectors/registry.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, ForbiddenError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { ConnectionAuthority } from './access.ts';
import { percentile, toDto } from './dto.ts';
import { connectorItem, requireConnectorEntitled } from './entitlement.ts';
import { assertFileInput, bindOf } from './files-service.ts';
import { deleteFileObjects } from './files-store.ts';
import { schedules } from './health.ts';
import { assertMayIssue, createIssues } from './issuing.ts';
import { validateMapping } from './mapping.ts';
import { revokeOAuth } from './oauth-tokens.ts';
import { resolveObjects } from './objects.ts';
import { assertOutboundRules, saveCreateOutbound } from './ops-api.ts';
import { type ConnectionRow, deleteConnection, insertConnection } from './repo.ts';
import { fileIdsOf } from './repo-files.ts';
import { listConnections } from './repo-list.ts';
import { listRuns, runStats } from './repo-runs.ts';
import { passCountsFor } from './repo-stats.ts';
import { purgeConnectionWebhooks } from './repo-sync.ts';
import { openVoidHolds } from './repo-void-hold.ts';
import { arrivalSummaries } from './repo-webhook-arrivals.ts';
import {
  assertSecretFree,
  awaitsProviderSecret,
  pastesSecret,
  rethrowSecretReuse,
  secretFingerprint,
} from './secret-fingerprint.ts';
import { dropCredentials, newWebhookSecret, storeCredential } from './secrets.ts';
import {
  auditActor,
  type Created,
  type CreateInput,
  requireConnection,
  secretsFor,
} from './service-shared.ts';
import {
  assertFileIdAllowed,
  assertModeSupported,
  assertOrg,
  assertPointer,
  assertSafeUrls,
  assertTemplateUsable,
  orgZoneOf,
  parseWith,
  prepare,
  requireConnector,
} from './validate.ts';
import { validateVoidWhen } from './void-when.ts';
import { NO_ARRIVALS, summaryOf } from './webhook-arrivals.ts';

export async function listAll(
  sctx: ServiceContext,
  query: z.infer<typeof ConnectionListQuerySchema>,
) {
  const rows = await listConnections(sctx.env.DB, {
    orgId: query.orgId,
    health: query.health,
    q: query.q,
    cursor: query.cursor,
    limit: query.limit + 1,
  });
  const page = rows.slice(0, query.limit);
  const ids = page.map((r) => r.id);
  const counts = await passCountsFor(sctx.env.DB, ids);
  const seen = await arrivalSummaries(sctx.env.DB, ids, sctx.clock.now());
  const holds = await openVoidHolds(sctx.env.DB, ids);
  return {
    items: page.map((r) => ({
      ...toDto(sctx.env, r, seen.get(r.id) ?? NO_ARRIVALS, (code) =>
        logShownAsStored(sctx, r, code),
      ),
      passCount: counts.get(r.id) ?? 0,
      voidHold: holds.get(r.id) ?? null,
    })),
    nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getDetail(
  sctx: ServiceContext,
  id: string,
): Promise<z.infer<typeof ConnectionDetailSchema>> {
  const conn = await requireConnection(sctx, id);
  const runs = await listRuns(sctx.env.DB, id, { limit: 20 });
  const stats = await runStats(sctx.env.DB, id);
  const durations = stats.rows
    .flatMap((r) => (r.duration_ms === null ? [] : [r.duration_ms]))
    .sort((a, b) => a - b);
  const errors = stats.rows.filter((r) => r.outcome === 'error').length;
  return {
    ...toDto(sctx.env, conn, await summaryOf(sctx, id), (code) =>
      logShownAsStored(sctx, conn, code),
    ),
    voidHold: (await openVoidHolds(sctx.env.DB, [id])).get(id) ?? null,
    runs,
    metrics: {
      p50Ms: percentile(durations, 0.5),
      p95Ms: percentile(durations, 0.95),
      errorRate: stats.rows.length ? errors / stats.rows.length : null,
      passCount: stats.passCount,
    },
  };
}

function logShownAsStored(sctx: ServiceContext, c: ConnectionRow, code: string): void {
  sctx.log.error('connection.config_shown_as_stored', {
    orgId: c.orgId,
    connectionId: c.id,
    connectorType: c.connectorType,
    code,
  });
}

export async function create(
  sctx: ServiceContext,
  actor: Actor,
  input: CreateInput,
  authority?: ConnectionAuthority,
): Promise<Created> {
  if (authority && authority.orgId !== input.orgId) throw new ForbiddenError();
  const issues = createIssues(input);
  if (issues) assertMayIssue(authority);
  const def = requireConnector(input.connectorType);
  await assertOrg(sctx, input.orgId);
  assertFileIdAllowed(def, input.fileId);
  const now = sctx.clock.now();
  const config = prepare(def, parseWith(def.configSchema, input.config, 'config'), {
    now,
    timeZone: await orgZoneOf(sctx, input.orgId),
  });
  await requireConnectorEntitled(sctx, input.orgId, connectorItem(def.type, config));
  assertFileInput(def, input.fileId, true);
  const mode =
    input.mode ??
    (def.capabilities.poll ? 'poll' : def.capabilities.webhook ? 'webhook' : 'manual');
  assertModeSupported(def, mode);
  validateMapping(input.mapping);
  if (input.voidWhen) validateVoidWhen(input.voidWhen);
  assertPointer(input.holderEmailField, 'holderEmailField');
  assertOutboundRules(def, { enabled: input.outbound, deleteOnVoid: input.deleteOnVoid });
  if (input.defaultTemplateId)
    await assertTemplateUsable(sctx, input.orgId, input.defaultTemplateId);
  if (input.autoCreate && !input.defaultTemplateId) {
    throw new ValidationError('Auto-create needs a default template.', [
      { path: 'defaultTemplateId', message: 'Required with autoCreate.' },
    ]);
  }
  if (input.webhookSecret && !def.capabilities.webhook) {
    throw new ValidationError('This connector takes no webhooks.', [
      { path: 'webhookSecret', message: 'Not supported.' },
    ]);
  }
  await assertSafeUrls(sctx, def.urls?.(config) ?? []);
  const secretsJson = input.secrets ? secretsFor(def, input.secrets) : null;

  const id = sctx.ids.id();
  const wantsWebhook = mode === 'webhook' || mode === 'hybrid';
  // A provider-issued secret (Stripe, Shopify) does not exist yet: it is pasted once the URL is registered.
  const pending = !input.webhookSecret && awaitsProviderSecret(def, config);
  const webhookSecret =
    wantsWebhook || input.webhookSecret
      ? (input.webhookSecret ?? (pending ? null : newWebhookSecret(sctx)))
      : null;
  const newCredentials: string[] = [];
  let outbound = { enabled: false, deleteOnVoid: false };

  const row: ConnectionRow = {
    id,
    orgId: input.orgId,
    connectorType: def.type,
    connectorVersion: def.version,
    name: input.name,
    config: config as ConnectionRow['config'],
    credentialId: null,
    webhookCredentialId: null,
    webhookPrevCredentialId: null,
    webhookPrevUntil: null,
    webhookSecretFp: null,
    webhookPrevSecretFp: null,
    mapping: input.mapping ?? null,
    defaultTemplateId: input.defaultTemplateId ?? null,
    holderEmailField: input.holderEmailField ?? null,
    autoCreate: input.autoCreate ?? false,
    autoEmail: input.autoEmail ?? false,
    onMissing: input.onMissing ?? 'flag',
    voidWhen: input.voidWhen ?? [],
    objects: resolveObjects(def, config, input.objects),
    mode,
    intervalSeconds: input.intervalSeconds ?? null,
    maxConcurrency: input.maxConcurrency ?? null,
    requestsPerMinute: input.requestsPerMinute ?? null,
    enabled: true,
    generation: 1,
    health: 'unknown',
    consecutiveFailures: 0,
    breakerOpenUntil: null,
    cursor: null,
    nextRunAt: schedules({ mode }) ? now : null,
    lastRunAt: null,
    lastSuccessAt: null,
    lastErrorCode: null,
    lastErrorAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const bind = await bindOf(sctx, def, input.orgId, input.fileId, config);
  try {
    if (secretsJson && secretsJson !== '{}') {
      row.credentialId = await storeCredential(
        sctx,
        {
          orgId: input.orgId,
          kind: 'connector',
          value: secretsJson,
          createdBy: actor.type === 'user' ? actor.id : null,
        },
        authority ?? 'system',
      );
      newCredentials.push(row.credentialId);
    }
    if (webhookSecret) {
      row.webhookCredentialId = await storeCredential(
        sctx,
        {
          orgId: input.orgId,
          kind: 'webhook',
          value: webhookSecret,
          createdBy: actor.type === 'user' ? actor.id : null,
        },
        authority ?? 'system',
      );
      newCredentials.push(row.webhookCredentialId);
    }
    if (input.webhookSecret && pastesSecret(def, row.config)) {
      row.webhookSecretFp = await secretFingerprint(sctx, input.webhookSecret);
      await assertSecretFree(sctx, row.webhookSecretFp, null, { orgId: input.orgId, config });
    }
    await insertConnection(sctx, row, { orgId: row.orgId, authority, issuing: issues }, bind);
    outbound = await saveCreateOutbound(sctx, row, input);
  } catch (error) {
    await dropCredentials(sctx, newCredentials);
    return rethrowSecretReuse(sctx, error);
  }
  await recordAudit(sctx, {
    orgId: row.orgId,
    ...auditActor(actor),
    action: 'connection.create',
    targetType: 'connection',
    targetId: id,
    detail: { connectorType: def.type, mode, name: input.name },
  });
  return {
    ...toDto(sctx.env, row, NO_ARRIVALS),
    outbound,
    ...(webhookSecret && !input.webhookSecret ? { webhookSecret } : {}),
  };
}

export async function remove(
  sctx: ServiceContext,
  actor: Actor,
  id: string,
  authority?: ConnectionAuthority,
): Promise<void> {
  const conn = await requireConnection(sctx, id);
  if (authority && authority.orgId !== conn.orgId) throw new ForbiddenError();
  const credentials = [conn.credentialId, conn.webhookCredentialId];
  const fileIds = await fileIdsOf(sctx.env.DB, conn.orgId, id);
  // The tokens live outside the connection row: revoke at the vendor and drop them, even if the vendor fails.
  const def = connectors.get(conn.connectorType);
  if (def?.oauth) await revokeOAuth(sctx, def, conn);
  try {
    const deleted = await deleteConnection(
      sctx,
      id,
      { orgId: conn.orgId, authority },
      conn.generation,
    );
    if (!deleted) {
      throw new ConflictError('The connection changed. Reload and retry.', 'CONNECTION_CONFLICT');
    }
  } catch (error) {
    // D1 may have committed the delete before reporting an error.
    await dropCredentials(sctx, credentials);
    throw error;
  }
  await dropCredentials(sctx, credentials);
  // The rows went with the connection; the objects follow, and the daily sweep takes any this misses.
  for (const fileId of fileIds) {
    try {
      await deleteFileObjects(sctx, conn.orgId, fileId);
    } catch (error) {
      sctx.log.error('connection.file_purge_failed', {
        connectionId: id,
        code: 'FILE_PURGE_FAILED',
        error,
      });
    }
  }
  try {
    await purgeConnectionWebhooks(sctx, id, { orgId: conn.orgId, authority });
  } catch (error) {
    // The connection is gone; the retention TTL still expires what this missed.
    sctx.log.error('connection.webhook_purge_failed', {
      connectionId: id,
      code: 'WEBHOOK_PURGE_FAILED',
      error,
    });
  }
  await recordAudit(sctx, {
    orgId: conn.orgId,
    ...auditActor(actor),
    action: 'connection.delete',
    targetType: 'connection',
    targetId: id,
    detail: { connectorType: conn.connectorType, name: conn.name },
  });
}

export { auditActor, requireConnection } from './service-shared.ts';
export { update } from './service-update.ts';
