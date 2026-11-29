import { makeSession } from '../../../../../test/helpers/index.ts';
import type { SessionAuth } from '../../../platform/auth.ts';
import { run } from '../../../platform/db.ts';
import { sha256Hex } from '../../../platform/ids.ts';
import { createServiceContext } from '../../../platform/service-context.ts';
import { type BlueprintKit, blueprintKit } from '../../templates/blueprint-test-fixtures.ts';
import { createToolRunner } from './index.ts';
import { loadDraft, type StoredDraft } from './repo-draft.ts';
import type { ToolScope, ToolUse } from './types.ts';

export const STORE = 'baked:starter-store-card';
export const SAMPLE = { holder: 'Ada', cardNumber: '0001' };

export interface ToolKit {
  kit: BlueprintKit;
  ctx: ReturnType<typeof createServiceContext>;
  /** A run row in `orgId` with an optional stored draft, and the scope for the member who started it. */
  start(opts?: {
    orgId?: string;
    roles?: ('org_admin' | 'read_only' | 'org_member')[];
    draft?: StoredDraft;
  }): Promise<{
    scope: ToolScope;
    userId: string;
    use: (name: string, input: unknown) => ReturnType<ReturnType<typeof createToolRunner>>;
  }>;
  draftOf(scope: ToolScope): Promise<StoredDraft | null>;
}

export async function toolKit(): Promise<ToolKit> {
  const kit = await blueprintKit();
  const ctx = createServiceContext(kit.env, { clock: kit.clock });
  let seq = 0;
  return {
    kit,
    ctx,
    async start(opts = {}) {
      const orgId = opts.orgId ?? kit.org.id;
      const member = await kit.member(orgId, (opts.roles ?? ['org_admin']) as never);
      const runId = `run-${++seq}`;
      await run(
        kit.env.DB,
        "UPDATE ai_runs SET status = 'done' WHERE org_id = ? AND status = 'running'",
        [orgId],
      );
      const session = await makeSession(kit.f, { userId: member.userId });
      await run(
        kit.env.DB,
        `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, reserved_credits, platform_month, draft,
           started_at, updated_at) VALUES (?, ?, 't', 'create', 'running', 6, '2026-11', ?, ?, ?)`,
        [
          runId,
          orgId,
          opts.draft ? JSON.stringify(opts.draft) : null,
          kit.clock.now(),
          kit.clock.now(),
        ],
      );
      const auth: SessionAuth = {
        kind: 'session',
        userId: member.userId,
        sessionId: await sha256Hex(session.cookieValue),
        roles: ['user'],
        csrfSecret: 'x',
        amr: 'oidc',
        mode: 'live',
      };
      const scope: ToolScope = { runId, orgId, auth, kind: 'create', templateId: null };
      const runner = createToolRunner(ctx, scope);
      return {
        scope,
        userId: member.userId,
        use: (name, input) => runner({ id: `u-${++seq}`, name, input } as ToolUse),
      };
    },
    draftOf: (scope) => loadDraft(kit.env.DB, scope.orgId, scope.runId),
  };
}
