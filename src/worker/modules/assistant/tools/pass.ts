import { PassBuildError } from '../../../../passkit/build.ts';
import { checkInput } from '../../../../passkit/template/manifest.ts';
import type { Personalization, TemplateManifest } from '../../../../passkit/types.ts';
import { ForbiddenError, NotFoundError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import type { ReissuePrincipal } from '../../passes/repo-bulk-principal.ts';
import type { Pass } from '../../passes/repo-map.ts';
import { getPass } from '../../passes/repo-read-pass.ts';
import { resolveTemplate } from '../../passes/template-resolve.ts';
import { getVersion } from '../../templates/repo.ts';
import { holdsCapability, requireCapability, runAuthorityOf } from './authority.ts';
import type { CheckPassChangeInput } from './inputs.ts';
import { LINK_UNCONFIRMED } from './link-gate.ts';
import { passLinks } from './link-gate-pass.ts';
import { clearDraft, memberTextOf, type PassChange, saveDraft } from './repo-draft.ts';
import { toolData, toolError } from './results.ts';
import type { ToolResult, ToolScope } from './types.ts';

const notFound = () => new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');

/**
 * The org's Test pass by id. The mode filter is in the SQL (an API-key style scope), so a Live pass, another
 * org's and a missing one are all the same "not found" and a Live pass's input is never read.
 */
export async function readTestPass(
  ctx: ServiceContext,
  orgId: string,
  passId: string,
): Promise<Pass> {
  const pass = await getPass(ctx.env.DB, passId, { orgId, mode: 'test', principal: 'api_key' });
  if (!pass || pass.orgId !== orgId || pass.mode !== 'test') throw notFound();
  return pass;
}

/**
 * Start-time proof for a pass target, before any credit: the starter is a member holding `passes:operate`
 * (a key or a platform admin is refused), and the pass is the org's own Test pass.
 */
export async function assertTestPass(
  ctx: ServiceContext,
  orgId: string,
  principal: ReissuePrincipal,
  passId: string,
): Promise<void> {
  const authority = runAuthorityOf(principal, 'pass');
  if (!(await holdsCapability(ctx, orgId, authority)))
    throw new ForbiddenError('You cannot change passes in this organization.', 'AI_PASS_FORBIDDEN');
  await readTestPass(ctx, orgId, passId);
}

/** The run's pass and its template's input schema, after the run's capability is proved afresh. */
async function loadRunPass(
  ctx: ServiceContext,
  scope: ToolScope,
): Promise<{ pass: Pass; manifest: TemplateManifest }> {
  await requireCapability(ctx, scope.orgId, scope.authority);
  if (!scope.passId) throw notFound();
  const pass = await readTestPass(ctx, scope.orgId, scope.passId);
  const version = await getVersion(ctx.env.DB, pass.templateId, pass.templateVersion);
  if (!version) throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  return { pass, manifest: version.manifest as unknown as TemplateManifest };
}

const inputFields = (manifest: TemplateManifest): Record<string, unknown> =>
  ((manifest.inputs as { properties?: Record<string, unknown> }).properties ?? {}) as Record<
    string,
    unknown
  >;

const CONTACT_WIDGETS = new Set(['email', 'phone']);

/** Inputs that hold an email address or phone number are not sent to the model. */
function withoutContacts(
  manifest: TemplateManifest,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const fields = inputFields(manifest) as Record<
    string,
    { format?: unknown; 'x-widget'?: unknown }
  >;
  return Object.fromEntries(
    Object.entries(input).filter(([name]) => {
      const f = fields[name];
      return !(f?.format === 'email' || CONTACT_WIDGETS.has(String(f?.['x-widget'])));
    }),
  );
}

/** `get_pass`: the pass's input and the input schema it follows, as data. */
export async function getPassTool(ctx: ServiceContext, scope: ToolScope): Promise<ToolResult> {
  const { pass, manifest } = await loadRunPass(ctx, scope);
  return toolData('pass_input', {
    passId: pass.id,
    revision: pass.version,
    input: withoutContacts(manifest, pass.personalization),
    schema: manifest.inputs,
  });
}

/**
 * `check_pass_change`: validates the changed fields against the template's input schema and keeps them on
 * the run with the pass's revision. An unknown field, an invalid value, or a link the member did not write
 * goes back to the model to fix.
 */
export async function checkPassChange(
  ctx: ServiceContext,
  scope: ToolScope,
  input: CheckPassChangeInput,
): Promise<ToolResult> {
  const { pass, manifest } = await loadRunPass(ctx, scope);
  const known = inputFields(manifest);
  // A check that fails leaves no draft: an earlier valid one must not be proposed after it.
  const refuse = async (message: string): Promise<ToolResult> => {
    await clearDraft(ctx.env.DB, scope.orgId, scope.runId, ctx.clock.now());
    return toolError(message);
  };
  const merged: Record<string, unknown> = { ...pass.personalization };
  const changes: PassChange[] = [];
  const seen = new Set<string>();
  for (const { field, valueJson } of input.changes) {
    if (!Object.hasOwn(known, field))
      return refuse(`FIELD_UNKNOWN: ${field} is not an input of this pass.`);
    if (seen.has(field)) return refuse(`FIELD_DUPLICATE: ${field} is set twice.`);
    seen.add(field);
    let after: unknown;
    try {
      after = JSON.parse(valueJson);
    } catch {
      return refuse(`INPUT_JSON: the value of ${field} is not valid JSON.`);
    }
    if (after === null) delete merged[field];
    else merged[field] = after;
    changes.push({ field, before: pass.personalization[field] ?? null, after });
  }
  const issues = checkInput(manifest, merged as Personalization);
  const errors: Array<{ code: string; message: string }> = issues.slice(0, 12).map((i) => ({
    code: 'INPUT_INVALID',
    message: `${i.path ? `${i.path}: ` : ''}${i.message}`,
  }));
  let links: string[] = [];
  let unrenderable = false;
  if (issues.length === 0)
    try {
      links = passLinks(
        ctx,
        await resolveTemplate(ctx, scope.orgId, pass.templateId, pass.templateVersion),
        pass.personalization,
        merged as Personalization,
        changes,
        await memberTextOf(ctx.env.DB, scope.orgId, scope.runId),
      );
    } catch (error) {
      if (!(error instanceof PassBuildError)) throw error;
      unrenderable = true;
      errors.push({ code: 'INPUT_INVALID', message: error.message });
    }
  if (links.length > 0)
    errors.push({
      code: LINK_UNCONFIRMED,
      message: `The change adds links the member did not write: ${links.join(', ')}. Remove them, or finish with outcome question to ask the member.`,
    });
  if (issues.length > 0 || unrenderable || changes.length === 0)
    await clearDraft(ctx.env.DB, scope.orgId, scope.runId, ctx.clock.now());
  else {
    await saveDraft(
      ctx.env.DB,
      scope.orgId,
      scope.runId,
      {
        base: { passId: pass.id, revision: pass.version },
        ops: [],
        changes,
        ...(links.length > 0 ? { links } : {}),
      },
      ctx.clock.now(),
    );
  }
  return {
    content: JSON.stringify({
      ok: errors.length === 0 && changes.length > 0,
      source: 'check_pass_change',
      data: { errors, changed: changes.map((c) => c.field) },
    }),
    isError: false,
  };
}
