import type { Personalization } from '../../../../passkit/types.ts';
import type { Json } from '../../../../shared/contracts/index.ts';
import type { ReleaseResult } from '../../../../shared/contracts/template-releases.ts';
import { assetsPayload } from '../../../../shared/designer-ops/images.ts';
import { versionBody } from '../../../../shared/designer-ops/version-doc.ts';
import type { AuthContext } from '../../../platform/auth.ts';
import { entitlementsOf } from '../../../platform/entitlements.ts';
import { ConflictError, FeatureLimitError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { actorOfAuth } from '../../operations/start-org.ts';
import { createPassIdempotent } from '../../passes/create.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import type { Actor } from '../../passes/service.ts';
import { authorizeTemplateWrite } from '../../templates/access.ts';
import { releaseTemplate } from '../../templates/release-flow.ts';
import { useBlueprint as forkFromBlueprint } from '../../templates/use-blueprint.ts';
import { buildDraft } from './draft-build.ts';
import { loadOwned } from './read.ts';
import {
  countTemplates,
  findRunTemplate,
  loadDraft,
  type StoredDraft,
  saveDraft,
} from './repo-draft.ts';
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

/** Apply always acts in Test, even for a Live session. A key stays in the mode it holds. */
function testAuth(auth: AuthContext): AuthContext {
  if (auth.kind === 'session') return { ...auth, mode: 'test' };
  return auth;
}

/**
 * Makes the template, releases it to Test alone and makes one sample pass. No model is involved. Progress is
 * kept on the run's draft, so a replayed step resumes where it stopped, and the pass is made under the key
 * `ai:<runId>:apply`, so it is never made twice. A crash between the template write and the progress write
 * leaves the template without its progress; the replay finds it for this run and adopts it.
 */
export async function applyCreate(ctx: ServiceContext, scope: ToolScope): Promise<ApplyResult> {
  const { orgId, runId } = scope;
  const auth = testAuth(scope.auth);
  await authorizeTemplateWrite(ctx, auth, orgId, 'templates:author');
  const draft = await loadDraft(ctx.env.DB, orgId, runId);
  if (!draft || !('blueprintId' in draft.base))
    throw new ConflictError('The run has no draft to apply.', 'AI_NO_DRAFT');
  const progress: NonNullable<StoredDraft['applied']> = { ...draft.applied };
  const persist = () =>
    saveDraft(ctx.env.DB, orgId, runId, { ...draft, applied: progress }, ctx.clock.now());

  const built = await buildDraft(ctx, scope, draft);
  if (!progress.templateId) {
    const found = await findRunTemplate(
      ctx.env.DB,
      orgId,
      runId,
      draft.base.blueprintId,
      built.name,
      auth.kind === 'session' ? auth.userId : null,
    );
    if (found) {
      progress.templateId = found;
      await persist();
    }
  }
  if (!progress.templateId) {
    const body = versionBody(built.doc, {});
    const made = await forkFromBlueprint(ctx, auth, draft.base.blueprintId, {
      orgId,
      name: built.name,
      version: {
        passJson: body.passJson,
        manifest: body.manifest as Record<string, Json>,
        assets: assetsPayload(built.doc.assets),
      },
      baseVersion: built.baseVersion,
    });
    const id = 'template' in made ? made.template?.id : made.id;
    if (!id) throw new ConflictError('The template was not made.', 'AI_APPLY_FAILED');
    progress.templateId = id;
    await persist();
  }
  const templateId = progress.templateId as string;
  const { row } = await loadOwned(ctx, scope, templateId, 'template');
  const version = row.headVersion;
  if (!version) throw new ConflictError('The template has no version.', 'AI_APPLY_FAILED');
  if (!progress.releaseId) {
    const released = await releaseTemplate(
      ctx,
      auth,
      templateId,
      orgId,
      { version, modes: ['test'] },
      {
        scope: 'templates:publish',
        capability: 'templates:publish',
        request: false,
        dryRun: false,
      },
    );
    const test = (released as ReleaseResult).modes?.test;
    if (!test?.releaseId)
      throw new ConflictError('The Test release was not made.', 'AI_APPLY_FAILED');
    progress.releaseId = test.releaseId;
    progress.releaseGeneration = test.generation;
    await persist();
  }
  if (progress.passId === undefined) {
    let passId: string | null = null;
    if (draft.testInput) {
      const authority = await tenantAuthorityOf(ctx, auth, orgId, 'passes:operate').catch(
        () => null,
      );
      if (authority) {
        const pass = await createPassIdempotent(
          ctx,
          {
            orgId,
            templateId,
            templateVersion: version,
            releaseId: progress.releaseId,
            releaseGeneration: progress.releaseGeneration,
            input: draft.testInput as Personalization,
            source: 'manual',
            mode: 'test',
            execution: { kind: 'tenant', authority },
            actor: actorOfAuth(auth) as Actor,
          },
          `ai:${runId}:apply`,
        );
        passId = pass.id;
      }
    }
    progress.passId = passId;
    await persist();
  }
  return { templateId, releaseId: progress.releaseId as string, passId: progress.passId ?? null };
}
