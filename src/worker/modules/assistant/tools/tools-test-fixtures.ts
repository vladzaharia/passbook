import { first, run } from '../../../platform/db.ts';
import { createServiceContext } from '../../../platform/service-context.ts';
import { loadUserAccessRevision } from '../../passes/repo-access-revision.ts';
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
    roles?: (
      | 'org_admin'
      | 'read_only'
      | 'template_author'
      | 'template_reviewer'
      | 'template_publisher'
      | 'pass_operator'
    )[];
    draft?: StoredDraft;
  }): Promise<{
    scope: ToolScope;
    userId: string;
    membershipId: string;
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
      await run(
        kit.env.DB,
        `INSERT INTO ai_threads (id, org_id, created_by, target_kind, created_at, last_activity_at)
         VALUES (?, ?, ?, 'new', ?, ?)`,
        [`th-${runId}`, orgId, member.userId, kit.clock.now(), kit.clock.now()],
      );
      await run(
        kit.env.DB,
        `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, reserved_credits, platform_month, draft,
           started_at, updated_at) VALUES (?, ?, ?, 'create', 'running', 6, '2026-11', ?, ?, ?)`,
        [
          runId,
          orgId,
          `th-${runId}`,
          opts.draft ? JSON.stringify(opts.draft) : null,
          kit.clock.now(),
          kit.clock.now(),
        ],
      );
      const membership = await first<{ id: string }>(
        kit.env.DB,
        'SELECT id FROM org_memberships WHERE org_id = ? AND user_id = ? AND revoked_at IS NULL',
        [orgId, member.userId],
      );
      const org = await first<{ access_revision: number }>(
        kit.env.DB,
        'SELECT access_revision FROM orgs WHERE id = ?',
        [orgId],
      );
      const membershipId = membership?.id as string;
      const scope: ToolScope = {
        runId,
        orgId,
        authority: {
          kind: 'deferred',
          membershipId,
          userId: member.userId,
          userAccessRevision: (await loadUserAccessRevision(kit.env.DB, member.userId)) ?? 0,
          orgAccessRevision: org?.access_revision ?? 1,
          capability: 'templates:author',
          mode: 'test',
        },
        kind: 'create',
        templateId: null,
      };
      const runner = createToolRunner(ctx, scope);
      return {
        scope,
        userId: member.userId,
        membershipId,
        use: (name, input) => runner({ id: `u-${++seq}`, name, input } as ToolUse),
      };
    },
    draftOf: (scope) => loadDraft(kit.env.DB, scope.orgId, scope.runId),
  };
}
