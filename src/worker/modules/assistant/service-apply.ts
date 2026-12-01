import type { Personalization } from '../../../passkit/types.ts';
import type { ApplyRunResponse } from '../../../shared/contracts/assistant.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { capabilityState, verifiedScopes } from '../../platform/auth-capability.ts';
import { actorOf } from '../../platform/context.ts';
import { first } from '../../platform/db.ts';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { AiProposalStaleError } from '../../platform/errors-ai.ts';
import { PreconditionFailedError } from '../../platform/errors-core.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { tenantPassForWrite } from '../passes/pass-access.ts';
import { updatePass } from '../passes/service.ts';
import { applyTemplateOps } from '../templates/ops-service.ts';
import { getTemplate } from '../templates/repo.ts';
import { ownerOfRun, proveRunCapability } from './owner.ts';
import { loadOwnRun, proposalOf } from './service-run.ts';
import { loadDraft, saveDraft } from './tools/repo-draft.ts';

/** A copy of the key that also reads templates, carrying the scope and capability tags of the original. */
function withReadScope(auth: AuthContext): AuthContext {
  if (auth.kind !== 'api_key' || auth.scopes.includes('templates:read')) return auth;
  const copy = { ...auth, scopes: [...auth.scopes, 'templates:read' as const] };
  const scope = verifiedScopes.get(auth);
  if (scope) verifiedScopes.set(copy, scope);
  const state = capabilityState.get(auth);
  if (state) capabilityState.set(copy, state);
  return copy;
}

/**
 * `POST /assistant/runs/{id}/apply`: saves a modify proposal through the ops route as the caller, a member or the key
 * that started the run (a version only: never a release or a pass). Their template rights are checked now, and the template must still be at the proposal's base.
 */
export async function applyProposal(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  id: string,
): Promise<ApplyRunResponse> {
  const owner = await ownerOfRun(ctx, auth, orgId);
  const row = await loadOwnRun(ctx, orgId, owner, id);
  await proveRunCapability(ctx, auth, orgId, row.target_kind);
  const proposal = proposalOf(row);
  if (!proposal) throw new ConflictError('This run has no proposal to apply.', 'AI_NO_PROPOSAL');
  if (proposal.kind === 'pass') return applyPassProposal(ctx, auth, orgId, id, proposal);
  const template = await getTemplate(ctx.env.DB, proposal.templateId);
  if (!template || template.orgId !== orgId)
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  if (template.headVersion !== proposal.baseVersion) throw new AiProposalStaleError();
  // A key proven to hold templates:write may read the template it edits; the ops route asks for read first.
  const editor = withReadScope(auth);
  try {
    const saved = await applyTemplateOps(
      ctx,
      editor,
      proposal.templateId,
      { baseVersion: proposal.baseVersion, ops: proposal.ops },
      false,
    );
    const version = saved.version ?? proposal.baseVersion;
    await recordAudit(ctx, {
      orgId,
      ...auditActorOf(auth),
      action: 'assistant.apply',
      targetType: 'template',
      targetId: proposal.templateId,
      detail: { runId: id, version },
    });
    const draft = await loadDraft(ctx.env.DB, orgId, id);
    if (draft)
      await saveDraft(
        ctx.env.DB,
        orgId,
        id,
        {
          ...draft,
          applied: { ...draft.applied, templateId: proposal.templateId, versionId: version },
        },
        ctx.clock.now(),
      );
    return { templateId: proposal.templateId, version };
  } catch (error) {
    // A save that lost a race with another editor is the same stale proposal.
    if (error instanceof AppError && error.code === 'TEMPLATE_VERSION_CONFLICT')
      throw new AiProposalStaleError();
    throw error;
  }
}

const auditActorOf = (auth: AuthContext) => {
  const actor = actorOf(auth);
  return { actorType: actor.type, actorId: actor.id };
};

/**
 * A pass proposal applied as the caller, through the passes service (the `PATCH /passes/{id}` path). A
 * Test pass only: the read filters the mode in SQL, so a Live pass is not found. The caller must hold
 * `passes:operate` now (before the base is compared), and the pass must still be at the revision the run read.
 */
async function applyPassProposal(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  runId: string,
  proposal: Extract<NonNullable<ReturnType<typeof proposalOf>>, { kind: 'pass' }>,
): Promise<ApplyRunResponse> {
  if (auth.kind !== 'session')
    throw new ForbiddenError(
      'The pass assistant changes a pass as a signed-in member, not a key.',
      'AI_PRINCIPAL_UNSUPPORTED',
    );
  const done = (await loadDraft(ctx.env.DB, orgId, runId))?.applied;
  if (done?.passId === proposal.passId && done.revision !== undefined)
    return { passId: proposal.passId, revision: done.revision };
  // `principal: 'api_key'` is deliberate: it puts the Test-mode filter in SQL, so a Live pass is 404, not MODE_MISMATCH.
  const { pass, authority, scope } = await tenantPassForWrite(ctx, auth, proposal.passId, {
    orgId,
    mode: 'test',
    principal: 'api_key',
  });
  // The write stamps the run id, so a retry after a failed draft save finds its own write and returns it.
  const own = await first<{ version: number }>(
    ctx.env.DB,
    'SELECT version FROM passes WHERE id = ? AND write_ref = ?',
    [pass.id, runId],
  );
  if (own) return { passId: pass.id, revision: own.version };
  if (pass.version !== proposal.baseRevision) throw new AiProposalStaleError();
  const input = Object.fromEntries(
    proposal.changes.map((c) => [c.field, c.after]),
  ) as Personalization;
  const fields = proposal.changes.map((c) => c.field);
  let audited: number | undefined;
  try {
    // The audit row joins the pass write's batch; an unchanged publish writes no batch, so it is recorded after.
    const detail = await updatePass(
      ctx,
      { type: 'user', id: auth.userId },
      pass.id,
      { input },
      {
        scope,
        authority,
        ifMatch: proposal.baseRevision,
        sourceRef: runId,
        alsoCommit: (g, version) => {
          g.audit({
            at: ctx.clock.now(),
            orgId,
            ...auditActorOf(auth),
            action: 'assistant.apply',
            targetType: 'pass',
            targetId: pass.id,
            requestId: ctx.requestId ?? null,
            ipPrefix: null,
            detail: JSON.stringify({ runId, revision: version, fields }),
          });
          audited = version;
        },
      },
    );
    if (audited !== detail.version)
      await recordAudit(ctx, {
        orgId,
        ...auditActorOf(auth),
        action: 'assistant.apply',
        targetType: 'pass',
        targetId: pass.id,
        detail: { runId, revision: detail.version, fields },
      });
    const draft = await loadDraft(ctx.env.DB, orgId, runId);
    if (draft)
      await saveDraft(
        ctx.env.DB,
        orgId,
        runId,
        { ...draft, applied: { ...draft.applied, passId: pass.id, revision: detail.version } },
        ctx.clock.now(),
      );
    return { passId: pass.id, revision: detail.version };
  } catch (error) {
    if (error instanceof PreconditionFailedError) throw new AiProposalStaleError();
    throw error;
  }
}
