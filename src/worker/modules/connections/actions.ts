import type { z } from 'zod';
import type {
  ConnectionRunsQuerySchema,
  ConnectionsSummarySchema,
  TestConnectionResponseSchema,
} from '../../../shared/contracts/index.ts';
import type { ListWindow } from '../../connectors/types.ts';
import type { AuthContext } from '../../platform/auth.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { assertLiveKey } from '../api-keys/service-connection-key.ts';
import { recordAudit } from '../audit/service.ts';
import { actorOfAuth } from '../operations/start-org.ts';
import { isOrgActive } from '../orgs/active.ts';
import { assertConnectionAuthority, type ConnectionAuthority } from './access.ts';
import type { toDto } from './dto.ts';
import { assertMayIssue, isArmed } from './issuing.ts';
import { patchConnection } from './repo.ts';
import { recordTestRun } from './repo-run-test.ts';
import { listRuns } from './repo-runs.ts';
import { summary } from './repo-stats.ts';
import { classify, prepare } from './runtime.ts';
import { startSync } from './schedule.ts';
import { adminBucketMs, adminInstanceId, backfillInstanceId } from './schedule-ids.ts';
import { dropCredentials, newWebhookSecret, overlapPatch, storeCredential } from './secrets.ts';
import { auditActor, requireConnection } from './service.ts';
import type { SyncOperation } from './sync-operation.ts';
import { firstRecord, sampleFields } from './test-config.ts';
import { assertModeSupported, requireConnector } from './validate.ts';
import { dtoOf } from './webhook-arrivals.ts';

/** Calls the connector's test(). Writes one finished 'test' run; never changes health or passes. */
export async function test(
  sctx: ServiceContext,
  actor: Actor,
  id: string,
  authority?: ConnectionAuthority,
): Promise<z.infer<typeof TestConnectionResponseSchema>> {
  const conn = await requireConnection(sctx, id);
  if (authority && authority.orgId !== conn.orgId) throw new ForbiddenError();
  const runId = sctx.ids.id();
  const startedAt = sctx.clock.now();
  const writer = { orgId: conn.orgId, authority };
  await assertConnectionAuthority(sctx, authority);
  let result: z.infer<typeof TestConnectionResponseSchema>;
  let httpStatus: number | null = null;
  try {
    await assertConnectionAuthority(sctx, authority);
    // A test removes nothing, so it lists without the linked refs.
    const prep = await prepare(sctx, conn, { withLinked: false });
    await assertConnectionAuthority(sctx, authority);
    if (conn.connectorType === 'zapier') await assertLiveKey(sctx, conn);
    const outcome = (await prep.def.test?.(prep.cc)) ?? {
      ok: true as const,
      detail: 'No test available.',
    };
    await assertConnectionAuthority(sctx, authority);
    const record = await firstRecord(prep.def, prep.cc);
    result = {
      ok: true,
      ...(outcome.detail ? { detail: outcome.detail } : {}),
      durationMs: sctx.clock.now() - startedAt,
      ...(record ? { sample: sampleFields(record) } : {}),
    };
  } catch (error) {
    await assertConnectionAuthority(sctx, authority);
    const failure = classify(error);
    httpStatus = failure.httpStatus;
    if (failure.code === 'INTERNAL')
      sctx.log.error('connection.test_failed', { connectionId: id, code: failure.code });
    result = { ok: false, errorCode: failure.code, durationMs: sctx.clock.now() - startedAt };
  }
  const recorded = await recordTestRun(
    sctx,
    {
      id: runId,
      connectionId: id,
      generation: conn.generation,
      actorId: actor.id,
      startedAt,
      finishedAt: sctx.clock.now(),
      outcome: result.ok ? 'unchanged' : 'error',
      errorCode: result.errorCode ?? null,
      httpStatus,
    },
    writer,
  );
  if (!recorded)
    throw new ConflictError('The connection changed. Reload and retry.', 'CONNECTION_CONFLICT');
  await recordAudit(sctx, {
    orgId: conn.orgId,
    ...auditActor(actor),
    action: 'connection.test',
    targetType: 'connection',
    targetId: id,
    detail: { ok: result.ok, errorCode: result.errorCode ?? null },
  });
  return result;
}

export async function syncNow(
  sctx: ServiceContext,
  actor: Actor,
  id: string,
  authority?: ConnectionAuthority,
  /** What the run is for, such as an applied file: it gets an instance of its own. */
  purpose?: string,
  /** Reports the run as an operation; a retry passes the one it restarts. */
  operation?: SyncOperation,
  window?: ListWindow,
): Promise<{ runId: string; workflowInstanceId: string }> {
  const conn = await requireConnection(sctx, id);
  if (authority && authority.orgId !== conn.orgId) throw new ForbiddenError();
  if (!conn.enabled) throw new ConflictError('The connection is disabled.', 'CONNECTION_DISABLED');
  if (!(await isOrgActive(sctx, conn.orgId))) {
    throw new ForbiddenError('The organization is not active.', 'ORG_INACTIVE');
  }
  const instanceId = window
    ? await backfillInstanceId(conn, sctx.clock.now(), window)
    : await adminInstanceId(conn, sctx.clock.now(), adminBucketMs(sctx.env), purpose);
  const started = await startSync(
    sctx,
    conn,
    window ? 'backfill' : 'admin',
    instanceId,
    actor.id,
    authority,
    operation,
    window,
  );
  // A backfill is audited once, as `connection.backfill`.
  if (!window)
    await recordAudit(sctx, {
      orgId: conn.orgId,
      ...auditActor(actor),
      action: 'connection.sync',
      targetType: 'connection',
      targetId: id,
    });
  return started;
}

/** Sync now as the API reports it: `operationId` names the operation, null when the sync joined an open run. */
export async function syncNowReported(
  sctx: ServiceContext,
  actor: Actor,
  id: string,
  authority: ConnectionAuthority | undefined,
  auth: AuthContext | undefined,
) {
  let operationId: string | null = null;
  const started = await syncNow(sctx, actor, id, authority, undefined, {
    actor: actorOfAuth(auth),
    onStarted: (op) => {
      operationId = op.id;
    },
  });
  return { ...started, operationId };
}

/**
 * Replaces the webhook secret and returns the new value once. The replaced secret stays valid for
 * `overlapSeconds` (0 drops it at once) because a sender can take up to an hour to switch; the one it
 * replaces in turn is dropped now.
 */
export async function rotateWebhookSecret(
  sctx: ServiceContext,
  actor: Actor,
  id: string,
  authority?: ConnectionAuthority,
  overlapSeconds = 86_400,
): Promise<{ webhookSecret: string; connection: ReturnType<typeof toDto> }> {
  const conn = await requireConnection(sctx, id);
  if (authority && authority.orgId !== conn.orgId) throw new ForbiddenError();
  // The holder of the signing secret decides which records issue, mail, rewrite and void passes.
  const armed = await isArmed(sctx.env.DB, conn);
  if (armed) assertMayIssue(authority);
  const def = requireConnector(conn.connectorType);
  assertModeSupported(def, conn.mode === 'poll' || conn.mode === 'manual' ? 'webhook' : conn.mode);
  const secret = newWebhookSecret(sctx);
  const credentialId = await storeCredential(
    sctx,
    {
      orgId: conn.orgId,
      kind: 'webhook',
      value: secret,
      createdBy: actor.type === 'user' ? actor.id : null,
    },
    authority ?? 'system',
  );
  let updated: number;
  try {
    updated = await patchConnection(
      sctx,
      id,
      {
        webhookCredentialId: credentialId,
        webhookSecretFp: null,
        ...overlapPatch(conn, overlapSeconds, sctx.clock.now()),
        updatedAt: sctx.clock.now(),
      },
      { actor: { orgId: conn.orgId, authority, issuing: armed }, generation: conn.generation },
    );
    if (!updated) {
      throw new ConflictError('The connection changed. Reload and retry.', 'CONNECTION_CONFLICT');
    }
  } catch (error) {
    await dropCredentials(sctx, [
      credentialId,
      conn.webhookCredentialId,
      conn.webhookPrevCredentialId,
    ]);
    throw error;
  }
  // The old current secret is now the previous one (when it overlaps); the previous one is gone.
  await dropCredentials(sctx, [
    conn.webhookPrevCredentialId,
    ...(overlapSeconds > 0 ? [] : [conn.webhookCredentialId]),
  ]);
  await recordAudit(sctx, {
    orgId: conn.orgId,
    ...auditActor(actor),
    action: 'connection.webhook_secret',
    targetType: 'connection',
    targetId: id,
    detail: { overlapSeconds },
  });
  const current = await requireConnection(sctx, id);
  if (authority && current.orgId !== conn.orgId) throw new ForbiddenError();
  return {
    webhookSecret: secret,
    connection: await dtoOf(sctx, current),
  };
}

export async function runs(
  sctx: ServiceContext,
  id: string,
  query: z.infer<typeof ConnectionRunsQuerySchema>,
) {
  await requireConnection(sctx, id);
  const rows = await listRuns(sctx.env.DB, id, { cursor: query.cursor, limit: query.limit + 1 });
  const page = rows.slice(0, query.limit);
  return { items: page, nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null };
}

export async function healthSummary(
  sctx: ServiceContext,
  orgId: string,
): Promise<z.infer<typeof ConnectionsSummarySchema>> {
  const { counts, attention } = await summary(sctx.env.DB, orgId);
  return {
    total: counts.reduce((n, c) => n + c.n, 0),
    byHealth: Object.fromEntries(counts.map((c) => [c.health, c.n])),
    attention: attention.map((a) => ({
      id: a.id,
      orgId: a.org_id,
      name: a.name,
      health: a.health,
      lastErrorCode: a.last_error_code,
      lastErrorAt: a.last_error_at,
    })),
  };
}

/** Stops accepting the previous secret now (a leaked secret, or the sender has switched). */
export async function revokePreviousWebhookSecret(
  sctx: ServiceContext,
  actor: Actor,
  id: string,
  authority?: ConnectionAuthority,
): Promise<ReturnType<typeof toDto>> {
  const conn = await requireConnection(sctx, id);
  if (authority && authority.orgId !== conn.orgId) throw new ForbiddenError();
  if (conn.webhookPrevCredentialId) {
    const updated = await patchConnection(
      sctx,
      id,
      {
        webhookPrevCredentialId: null,
        webhookPrevUntil: null,
        webhookPrevSecretFp: null,
        updatedAt: sctx.clock.now(),
      },
      {
        actor: { orgId: conn.orgId, authority },
        prevCredentialId: conn.webhookPrevCredentialId,
      },
    );
    if (!updated) {
      throw new ConflictError('The connection changed. Reload and retry.', 'CONNECTION_CONFLICT');
    }
    await dropCredentials(sctx, [conn.webhookPrevCredentialId]);
    await recordAudit(sctx, {
      orgId: conn.orgId,
      ...auditActor(actor),
      action: 'connection.webhook_secret_revoke_previous',
      targetType: 'connection',
      targetId: id,
    });
  }
  return await dtoOf(sctx, await requireConnection(sctx, id));
}
