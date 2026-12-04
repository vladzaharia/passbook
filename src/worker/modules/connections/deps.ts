import { validateInput } from '../../../passkit/build.ts';
import type { Json } from '../../../shared/contracts/common.ts';
import type { ConnectorDefinition } from '../../connectors/types.ts';
import type { Job } from '../../jobs/types.ts';
import { type DnsResolver, dohResolver } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { enqueueRefreshPush } from '../delivery/service.ts';
import { applyConnectionRecord, markPassMissing } from '../passes/connection-passes.ts';
import { createPassFromConnection } from '../passes/connection-passes-create.ts';
import { createTemplateRegistry } from '../templates/registry.ts';
import { requireApprovedRelease } from '../templates/releases.ts';
import { resolverFor } from '../webhooks/resolver-memo.ts';
import type { ConnectionRow } from './repo.ts';

/** Everything the sync engine reaches outside this module for. Tests replace pieces with `setDeps`. */
export interface ConnectionDeps {
  applyConnectionRecord: typeof applyConnectionRecord;
  createPassFromConnection: typeof createPassFromConnection;
  markPassMissing: typeof markPassMissing;
  requireApprovedRelease: typeof requireApprovedRelease;
  enqueueRefreshPush: typeof enqueueRefreshPush;
  enqueueJob(ctx: ServiceContext, job: Job): Promise<void>;
  /** Throws when `fields` do not satisfy the template's input schema. */
  validateFields(
    ctx: ServiceContext,
    template: { id: string; version: string | null },
    fields: Record<string, Json>,
  ): Promise<void>;
  /** Pacing delay between request batches. */
  sleep(ms: number): Promise<void>;
  /** Removes the vendor-side webhooks of a managed connector before its tokens are dropped; the managed-webhook store (X8) fills it in. */
  unregisterHooks(
    ctx: ServiceContext,
    def: ConnectorDefinition,
    conn: ConnectionRow,
  ): Promise<void>;
  resolver: DnsResolver | undefined;
  fetchImpl: typeof fetch | undefined;
}

const real: ConnectionDeps = {
  applyConnectionRecord,
  createPassFromConnection,
  markPassMissing,
  requireApprovedRelease,
  enqueueRefreshPush,
  enqueueJob: async (ctx, job) => {
    await ctx.env.JOBS.send(job);
  },
  validateFields: async (ctx, template, fields) => {
    const resolved = await createTemplateRegistry(ctx.env).resolve(
      template.id,
      template.version ?? undefined,
    );
    validateInput(resolved, fields);
  },
  unregisterHooks: async () => {},
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  resolver: undefined,
  fetchImpl: undefined,
};

let current: ConnectionDeps = real;

/** The managed-webhook store plugs in here at load; it sits above the sync engine, which imports this file. */
export function bindUnregisterHooks(fn: ConnectionDeps['unregisterHooks']): void {
  if (current.unregisterHooks === real.unregisterHooks)
    current = { ...current, unregisterHooks: fn };
  real.unregisterHooks = fn;
}

export function getDeps(): ConnectionDeps {
  return current;
}

/** Test seam. */
export function setDeps(overrides: Partial<ConnectionDeps>): void {
  current = { ...current, ...overrides };
}

export function resetDeps(): void {
  current = real;
}

/** The test resolver, else the pinned e2e table (`WEBHOOK_TEST_DNS`), else memoised DoH. */
export function resolverOf(deps: ConnectionDeps, sctx: ServiceContext): DnsResolver {
  if (deps.resolver) return deps.resolver;
  if (deps.fetchImpl) return dohResolver(deps.fetchImpl);
  return resolverFor(sctx.env, () => sctx.clock.now());
}
