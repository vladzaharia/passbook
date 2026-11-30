import type { Personalization } from '../../../../passkit/types.ts';
import { entitlementsOf } from '../../../platform/entitlements.ts';
import { AppError, ConflictError, FeatureLimitError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { createPassIdempotent } from '../../passes/create.ts';
import type { Actor } from '../../passes/service.ts';
import { releaseTestDeferred } from '../../templates/release-flow-deferred.ts';
import { getTemplate } from '../../templates/repo.ts';
import { forkIntoOrg, memberAuthority } from './apply-fork.ts';
import { holdsCapability, requireCapability } from './authority.ts';
import { buildDraft } from './draft-build.ts';
import { holdUnconfirmed, LINK_UNCONFIRMED, refusedKeyIn } from './link-gate.ts';
import { countTemplates, loadDraft, type StoredDraft, saveDraft } from './repo-draft.ts';
import type { ApplyResult, ToolScope } from './types.ts';

/**
 * The template limit, checked when a run starts so a full org is refused before any credit is held. `null`
 * is no cap, a missing value is 0 (fails closed). Throws `FeatureLimitError`.
 */
export async function assertTemplateSlot(ctx: ServiceContext, orgId: string): Promise<void> {
  const value = (await entitlementsOf(ctx, orgId)).templates;
  const limit = typeof value === 'number' ? value : value === null ? null : 0;
  if (limit === null) return;
  const used = await countTemplates(ctx.env.DB, orgId);
  if (used >= limit) throw new FeatureLimitError({ key: 'templates', limit, used });
}

/**
 * The create apply, as the run's deferred authority (no session), in Test only. Each step is proved
 * again by its own grant and persisted, so a replay resumes: the template by the id made for this run
 * (never by name), the release by the template's version, the pass by its idempotency key. A member who
 * cannot review and publish ends the run at the template, one without `passes:operate` at the release.
 */
export async function applyCreate(ctx: ServiceContext, scope: ToolScope): Promise<ApplyResult> {
  const { orgId, runId, authority } = scope;
  await requireCapability(ctx, orgId, authority);
  const draft = await loadDraft(ctx.env.DB, orgId, runId);
  if (!draft) throw new ConflictError('The run has no draft to apply.', 'AI_DRAFT_MISSING');
  if (!draft.applied?.templateId) {
    if (refusedKeyIn(draft.ops))
      throw new ConflictError('The draft sets a key the assistant may not.', 'AI_OP_REFUSED');
    if ((await holdUnconfirmed(ctx, scope)).length > 0)
      throw new ConflictError('The draft adds links the member did not write.', LINK_UNCONFIRMED);
  }
  const applied = draft.applied ?? {};
  draft.applied = applied;
  const persist = () => saveDraft(ctx.env.DB, orgId, runId, draft, ctx.clock.now());
  if (!applied.templateId) {
    applied.templateId = ctx.ids.id();
    await persist();
  }
  const templateId = applied.templateId;
  let template = await getTemplate(ctx.env.DB, templateId);
  if (template && template.orgId !== orgId)
    throw new ConflictError(
      'The template changed. Start the run again.',
      'TEMPLATE_VERSION_CONFLICT',
    );
  if (!template) {
    await forkIntoOrg(ctx, scope, await buildDraft(ctx, scope, draft), templateId);
    template = await getTemplate(ctx.env.DB, templateId);
  }
  if (!template?.headVersion)
    throw new ConflictError(
      'The template was not saved. Start the run again.',
      'TEMPLATE_VERSION_CONFLICT',
    );
  if (!applied.versionId) {
    applied.versionId = template.headVersion;
    await persist();
  }
  const versionId = applied.versionId;
  const ended = { templateId, releaseId: null, passId: null };
  if (
    !(await holdsCapability(ctx, orgId, authority, 'templates:review')) ||
    !(await holdsCapability(ctx, orgId, authority, 'templates:publish'))
  ) {
    ctx.log.info('ai.apply.release_skipped', { orgId, runId, code: 'AI_RELEASE_NOT_PERMITTED' });
    return ended;
  }
  if (!applied.releaseId) {
    const released = await releaseTestDeferred(
      ctx,
      (capability) => memberAuthority(scope, capability),
      templateId,
      orgId,
      versionId,
    );
    applied.releaseId = released.releaseId;
    applied.releaseGeneration = released.generation;
    await persist();
  }
  const releaseId = applied.releaseId;
  if (applied.passId === undefined) {
    applied.passId = draft.testInput ? await testPass(ctx, scope, draft, versionId) : null;
    await persist();
  }
  return { templateId, releaseId, passId: applied.passId ?? null };
}

/** The Test pass for the sample input, or null when the member lacks `passes:operate`. */
async function testPass(
  ctx: ServiceContext,
  scope: ToolScope,
  draft: StoredDraft,
  version: string,
): Promise<string | null> {
  const { orgId, runId, authority } = scope;
  if (!(await holdsCapability(ctx, orgId, authority, 'passes:operate'))) {
    ctx.log.info('ai.apply.pass_skipped', { orgId, runId, code: 'AI_PASS_NOT_PERMITTED' });
    return null;
  }
  try {
    const pass = await createPassIdempotent(
      ctx,
      {
        orgId,
        templateId: draft.applied?.templateId as string,
        templateVersion: version,
        releaseId: draft.applied?.releaseId as string,
        releaseGeneration: draft.applied?.releaseGeneration as number,
        input: draft.testInput as Personalization,
        source: 'manual',
        mode: 'test',
        execution: {
          kind: 'deferred',
          starter: {
            kind: 'membership',
            membershipId: authority.membershipId,
            userId: authority.userId,
            userAccessRevision: authority.userAccessRevision,
            orgAccessRevision: authority.orgAccessRevision,
          },
        },
        actor: { type: 'user', id: authority.userId } as Actor,
      },
      `ai:${runId}:apply`,
    );
    return pass.id;
  } catch (error) {
    ctx.log.error('ai.apply.pass_failed', {
      orgId,
      runId,
      code: error instanceof AppError ? error.code : 'AI_PASS_FAILED',
    });
    throw error;
  }
}
