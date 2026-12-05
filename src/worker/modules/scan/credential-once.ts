import type { Context } from 'hono';
import { modeOf } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import {
  idempotencyKeyHeader,
  principalOf,
  sortedQuery,
  withIdempotency,
} from '../../platform/idempotency.ts';
import {
  type IdempotencyId,
  type Settle,
  settleStatement,
} from '../../platform/repo-idempotency.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * The stored form of an answer, by allowlist: only the fields of its schema, with the secret fields null.
 * A field added to the answer later is stored only if the schema names it, and never a secret by accident.
 */
export function withoutSecrets(
  schema: { shape: Record<string, unknown> },
  value: object,
  secrets: readonly string[],
): Record<string, unknown> {
  const from = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(schema.shape).map((k) => [k, secrets.includes(k) ? null : from[k]]),
  );
}

export interface CredentialOnce<T> {
  orgId: string;
  /** What the request means, hashed to tell a retry from another request (the body and any query flag). */
  body: unknown;
  status: 200 | 201;
  /**
   * `settle(answer)` is a statement for the caller's commit batch: the redacted answer commits with the work.
   * `committed()` marks the commit: a refusal after it (a failed read-back) still keeps the claim.
   */
  execute: (settle?: Settle<T>, committed?: () => void) => Promise<T>;
  /** The stored form of the answer: the same, minus every secret. */
  redact: (full: T) => unknown;
}

/**
 * `Idempotency-Key` for a call that makes a secret. Without the header the call just runs and nothing
 * is stored. With it, the first call runs once and gets the secret; the answer kept for a replay has
 * every secret null, so a replay returns the same ids with `Idempotent-Replayed: true` and never the
 * secret. A claim left unsettled (a failed settle, a dead call, an error that is not a refusal and so may follow the commit) is never reclaimed, so a retry cannot mint a second secret. A caller that lost the answer calls again without the key, which replaces the credential.
 */
export async function credentialOnce<T>(
  c: Context<AppBindings>,
  ctx: ServiceContext,
  { orgId, body, status, execute, redact }: CredentialOnce<T>,
): Promise<Response> {
  const key = idempotencyKeyHeader(c.req.header('idempotency-key'));
  if (key === undefined) return c.json((await execute()) as never, status);
  const auth = c.var.auth;
  if (!auth) throw new Error('A principal is required.');
  let full: T | undefined;
  let kept = false;
  const scope = {
    orgId,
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
      full = await execute(settle, () => {
        kept = true;
      });
      return { status, body: redact(full) };
    },
    { reclaim: false, keep: () => kept },
  );
  if (!result.replayed) return c.json(full as never, status);
  c.header('Idempotent-Replayed', 'true');
  return c.json(result.body as never, result.status as 200);
}
