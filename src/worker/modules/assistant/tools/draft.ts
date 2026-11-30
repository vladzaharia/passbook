import type { z } from 'zod';
import { checkInput } from '../../../../passkit/template/manifest.ts';
import type { Personalization, TemplateManifest } from '../../../../passkit/types.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { loadRunImages } from '../images.ts';
import { buildDraft, validateDraft } from './draft-build.ts';
import type { CheckDraftInput } from './inputs.ts';
import { loadDraft, type StoredDraft, saveDraft } from './repo-draft.ts';
import { toolError } from './results.ts';
import type { ToolResult, ToolScope } from './types.ts';

const GROUPS = [
  'headerFields',
  'primaryFields',
  'secondaryFields',
  'auxiliaryFields',
  'backFields',
] as const;

/** The rendered fields, short enough to read in a tool result. */
function summarize(passJson: Record<string, unknown> | null) {
  if (!passJson) return [];
  const style = Object.values(passJson).find(
    (v): v is Record<string, unknown> =>
      typeof v === 'object' && v !== null && !Array.isArray(v) && GROUPS.some((g) => g in v),
  );
  return GROUPS.flatMap((g) => {
    const list = style?.[g];
    if (!Array.isArray(list)) return [];
    return list.slice(0, 8).map((f: { label?: unknown; value?: unknown }) => ({
      group: g,
      label: String(f.label ?? ''),
      value: String(f.value ?? '').slice(0, 80),
    }));
  });
}

type Input = z.infer<typeof CheckDraftInput>;

/** Applies, validates in dry run, and stores the draft on the run when it has no errors. */
export async function checkDraft(
  ctx: ServiceContext,
  scope: ToolScope,
  input: Input,
): Promise<ToolResult> {
  const prior = await loadDraft(ctx.env.DB, scope.orgId, scope.runId);
  // The run's own images become draft files the ops point at by name (D13).
  const assets =
    prior?.assets ?? (await loadRunImages(ctx, scope.orgId, scope.runId)).map((i) => i.asset);
  const draft: StoredDraft = {
    base: input.base,
    ops: input.ops,
    ...(assets.length > 0 ? { assets } : {}),
  };
  const built = await buildDraft(ctx, scope, draft);
  const checked = await validateDraft(ctx, scope, built);
  const errors = checked.report.issues.filter((i) => i.severity === 'error');
  if (errors.length === 0) {
    const keep =
      prior?.testInput &&
      checkInput(
        built.doc.manifest as unknown as TemplateManifest,
        prior.testInput as Personalization,
      ).length === 0;
    await saveDraft(
      ctx.env.DB,
      scope.orgId,
      scope.runId,
      { ...draft, ...(keep ? { testInput: prior.testInput } : {}) },
      ctx.clock.now(),
    );
  }
  return {
    content: JSON.stringify({
      ok: errors.length === 0,
      source: 'check_draft',
      data: {
        errors: errors
          .slice(0, 12)
          .map((i) => ({ code: i.code, message: i.message, path: i.path })),
        warnings: checked.report.issues.filter((i) => i.severity === 'warning').length,
        fields: summarize(checked.passJson),
      },
    }),
    isError: false,
  };
}

/** Validates the sample input against the draft's input schema and stores it on the run. */
export async function setTestInput(
  ctx: ServiceContext,
  scope: ToolScope,
  inputJson: string,
): Promise<ToolResult> {
  const draft = await loadDraft(ctx.env.DB, scope.orgId, scope.runId);
  if (!draft) return toolError('NO_DRAFT: call check_draft until it has no errors first.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(inputJson);
  } catch {
    return toolError('INPUT_JSON: inputJson is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    return toolError('INPUT_JSON: inputJson must be a JSON object.');
  const built = await buildDraft(ctx, scope, draft);
  const issues = checkInput(
    built.doc.manifest as unknown as TemplateManifest,
    parsed as Personalization,
  );
  if (issues.length > 0)
    return toolError(
      `INPUT_INVALID: ${issues
        .slice(0, 12)
        .map((i) => `${i.path ? `${i.path}: ` : ''}${i.message}`)
        .join(' | ')}`,
    );
  await saveDraft(
    ctx.env.DB,
    scope.orgId,
    scope.runId,
    { ...draft, testInput: parsed as Record<string, unknown> },
    ctx.clock.now(),
  );
  return { content: JSON.stringify({ ok: true }), isError: false };
}
