import type { z } from 'zod';
import type {
  StatusResponseSchema,
  WorkflowRunListSchema,
} from '../../../shared/contracts/status.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { lastIdentityCheck } from '../identities/check.ts';
import { ensurePlatformIdentity, listIdentityRows } from '../identities/repo.ts';
import { listPushKeyMeta } from '../identities/repo-push-keys.ts';
import { checkAlerts } from './alerts.ts';
import {
  type Component,
  checkBuild,
  checkConnections,
  checkDatabase,
  checkEmail,
  checkOidc,
  checkQueue,
  checkStorage,
  checkWorkflows,
  type Draft,
  SEVERITY,
  worst,
} from './checks.ts';
import { checkChannelApply } from './checks-channels.ts';
import { checkKek, checkTerminalFailures } from './checks-health.ts';
import { identityComponent } from './checks-identity.ts';
import { checkKeys } from './checks-keys.ts';
import { checkWalletCredentials } from './checks-wallet.ts';
import { checkCron } from './cron-check.ts';
import { personalOrgsAmong, recentWorkflowRuns } from './repo.ts';
import { checkBreakglass, checkRateLimits, checkTurnstile } from './security-checks.ts';

export { recordCronRun } from './cron.ts';

export type Status = z.infer<typeof StatusResponseSchema>;
type RunList = z.infer<typeof WorkflowRunListSchema>;

type Marked = Component & Pick<Draft, 'personal' | 'keyView'>;

const CACHE_TTL_MS = 15_000;
const cache = new WeakMap<D1Database, { at: number; status: Status }>();

export function clearStatusCache(db?: D1Database): void {
  if (db) cache.delete(db);
}

export interface StatusDeps {
  fetch?: typeof fetch;
  /** Skip the short cache (Recheck). Probes stay bounded; OIDC discovery keeps its own cache. */
  fresh?: boolean;
}

async function identityComponents(ctx: ServiceContext) {
  try {
    await ensurePlatformIdentity(ctx.env, ctx.clock.now(), ctx.log);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.info('status.platform_identity_missing', { code: error.code });
  }
  const rows = await listIdentityRows(ctx.env.DB);
  const checks = await Promise.all(rows.map((row) => lastIdentityCheck(ctx.env.DB, row.id)));
  const keyTeams = new Set(
    (await listPushKeyMeta(ctx.env.DB, [...new Set(rows.map((r) => r.team_identifier))])).map(
      (k) => k.team_identifier,
    ),
  );
  const items = rows.map((row, i) => identityComponent(ctx, row, checks[i] ?? null, keyTeams));
  if (!rows.some((r) => r.id === 'platform'))
    items.push({
      id: 'identity:platform',
      kind: 'identity',
      label: 'Platform identity',
      state: 'not_configured',
      detail: 'No platform certificate.',
    });
  return items;
}

/** Overall ignores only not_in_use parts: a required part that is not configured must surface. */
function overall(components: Component[]): Component['state'] {
  const active = components.filter((c) => c.state !== 'not_in_use');
  return active.length ? worst(active.map((c) => c.state)) : 'not_in_use';
}

/** Cached for a few seconds per isolate; probes are cheap and bounded. */
export async function getStatus(ctx: ServiceContext, deps: StatusDeps = {}): Promise<Status> {
  const now = ctx.clock.now();
  const hit = cache.get(ctx.env.DB);
  if (!deps.fresh && hit && now >= hit.at && now - hit.at < CACHE_TTL_MS) return hit.status;

  const parts = await Promise.all([
    checkDatabase(ctx),
    checkStorage(ctx),
    checkQueue(ctx),
    checkWorkflows(ctx),
    identityComponents(ctx),
    checkEmail(ctx),
    checkOidc(ctx, deps.fetch ?? fetch),
    checkConnections(ctx),
    checkCron(ctx),
    checkBuild(ctx),
    checkRateLimits(ctx),
    checkBreakglass(ctx),
    checkTurnstile(ctx),
    checkKek(ctx),
    checkKeys(ctx),
    checkTerminalFailures(ctx),
    checkChannelApply(ctx),
    checkWalletCredentials(ctx),
    checkAlerts(ctx),
  ]);
  const orgOf = (c: Draft) => (typeof c.data?.orgId === 'string' ? c.data.orgId : null);
  const personal = await personalOrgsAmong(
    ctx.env.DB,
    parts.flat().flatMap((c) => orgOf(c) ?? []),
  );
  const components: Marked[] = parts
    .flat()
    .map((c) => ({
      ...c,
      checkedAt: now,
      ...(personal.has(orgOf(c) ?? '') ? { personal: true as const } : {}),
    }))
    .sort((a, b) => SEVERITY[a.state] - SEVERITY[b.state]);
  const version = ctx.env.CF_VERSION;
  const status: Status = {
    overall: overall(components),
    build: {
      id: version?.id ?? null,
      tag: version?.tag || null,
      timestamp: version?.timestamp ?? null,
    },
    components,
  };
  cache.set(ctx.env.DB, { at: now, status });
  return status;
}

/**
 * The cached status as a caller sees it: a key gets no row of a personal organization and the key view of a
 * row that names one; counts and overall are the same for everyone. The markers never leave.
 */
export function statusFor(status: Status, forKey: boolean): Status {
  const components = (status.components as Marked[]).flatMap(({ personal, keyView, ...c }) => {
    if (!forKey) return [c];
    if (personal) return [];
    return [keyView ? { ...keyView, checkedAt: c.checkedAt } : c];
  });
  return { ...status, components };
}

export async function listWorkflowRuns(ctx: ServiceContext, forKey = false): Promise<RunList> {
  const rows = await recentWorkflowRuns(ctx.env.DB, 50, forKey);
  return {
    nextCursor: null,
    items: rows.map((r) => ({
      instanceId: r.instance_id,
      kind: r.kind,
      orgId: r.org_id,
      targetId: r.target_id,
      status: r.status,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      errorCode: r.error_code,
    })),
  };
}
