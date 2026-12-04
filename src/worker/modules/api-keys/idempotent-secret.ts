import type { Context } from 'hono';
import { modeOf } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import {
  idempotencyKeyHeader,
  principalOf,
  sortedQuery,
  withIdempotency,
} from '../../platform/idempotency.ts';
import { type IdempotencyId, settleStatement } from '../../platform/repo-idempotency.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** The statement that stores the redacted answer: it goes into the batch that commits the work, so the two land together. */
export type Settle<T> = (full: T) => D1PreparedStatement;

/**
 * `Idempotency-Key` for a call that returns a secret: the first call runs once and gets the secret; the stored
 * response (24 hours, plain in D1) is kept without it, so a replay returns the key and never the secret. A client
 * that lost the response rotates or revokes again. `execute` gets `settle`: a caller that commits in one batch adds
 * `settle(answer)` to it, so the answer is stored with the work. An unsettled claim is never reclaimed, so a call that
 * committed and then failed cannot mint a second secret on retry.
 */
export async function idempotentSecret<T>(
  c: Context<AppBindings>,
  ctx: ServiceContext,
  orgId: string | null,
  body: unknown,
  status: 201,
  execute: (settle?: Settle<T>) => Promise<T>,
  /** The stored form of the response: the same, minus every secret. */
  redact: (full: T) => unknown,
): Promise<Response> {
  const key = idempotencyKeyHeader(c.req.header('idempotency-key'));
  if (key === undefined) return c.json((await execute()) as never, status);
  const auth = c.var.auth;
  if (!auth) throw new Error('A principal is required.');
  let full: T | undefined;
  const scope = {
    orgId: orgId ?? 'platform',
    mode: modeOf(auth),
    principal: principalOf(auth),
    operation: `${c.req.method} ${c.req.routePath}`,
  };
  const id: IdempotencyId = [scope.orgId, scope.mode, scope.principal, scope.operation, key];
  const settle: Settle<T> = (answer) =>
    settleStatement(ctx.env.DB, id, status, JSON.stringify(redact(answer) ?? null));
  const result = await withIdempotency(
    ctx,
    {
      ...scope,
      key,
      request: { method: c.req.method, path: c.req.path, query: sortedQuery(c.req.url), body },
    },
    async () => {
      full = await execute(settle);
      return { status, body: redact(full) };
    },
    { reclaim: false },
  );
  if (!result.replayed) return c.json(full as never, status);
  c.header('Idempotent-Replayed', 'true');
  return c.json(result.body as never, result.status as 201);
}
