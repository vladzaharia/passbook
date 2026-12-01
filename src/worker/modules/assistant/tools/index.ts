import { AppError } from '../../../platform/errors-core.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { requireCapability } from './authority.ts';
import { checkDraft, setTestInput } from './draft.ts';
import {
  CheckDraftInput,
  CheckPassChangeSchema,
  FinishInputSchema,
  GetBlueprintInput,
  GetTemplateInput,
  SetTestInputInput,
} from './inputs.ts';
import { checkPassChange, getPassTool } from './pass.ts';
import { getBlueprint, getTemplate } from './read.ts';
import { loadDraft } from './repo-draft.ts';
import { describeError, toolError } from './results.ts';
import type { ToolResult, ToolRunner, ToolScope, ToolUse } from './types.ts';

export { applyCreate } from './apply.ts';
export * from './authority.ts';
export type * from './types.ts';

function parse<T>(
  schema: {
    safeParse(
      v: unknown,
    ): { success: true; data: T } | { success: false; error: { message: string } };
  },
  use: ToolUse,
): { ok: true; data: T } | { ok: false; result: ToolResult } {
  const r = schema.safeParse(use.input);
  return r.success
    ? { ok: true, data: r.data }
    : {
        ok: false,
        result: toolError(
          `INPUT_INVALID: ${use.name} input is invalid. ${r.error.message}`.slice(0, 600),
        ),
      };
}

const PASS_TOOLS = new Set(['get_pass', 'check_pass_change', 'finish']);
const isPassTool = (name: string) => name === 'get_pass' || name === 'check_pass_change';

async function dispatch(ctx: ServiceContext, scope: ToolScope, use: ToolUse): Promise<ToolResult> {
  // A pass run reads and proposes input changes only; a template run never reaches a pass.
  if (scope.passId ? !PASS_TOOLS.has(use.name) : isPassTool(use.name))
    return toolError(`UNKNOWN_TOOL: ${use.name} is not a tool for this run.`);
  switch (use.name) {
    case 'get_blueprint': {
      const p = parse(GetBlueprintInput, use);
      return p.ok ? getBlueprint(ctx, scope, p.data.id) : p.result;
    }
    case 'get_pass':
      return getPassTool(ctx, scope);
    case 'check_pass_change': {
      const p = parse(CheckPassChangeSchema, use);
      return p.ok ? checkPassChange(ctx, scope, p.data) : p.result;
    }
    case 'get_template': {
      const p = parse(GetTemplateInput, use);
      return p.ok ? getTemplate(ctx, scope, p.data.id) : p.result;
    }
    case 'check_draft': {
      const p = parse(CheckDraftInput, use);
      return p.ok ? checkDraft(ctx, scope, p.data) : p.result;
    }
    case 'set_test_input': {
      const p = parse(SetTestInputInput, use);
      return p.ok ? setTestInput(ctx, scope, p.data.inputJson) : p.result;
    }
    case 'finish': {
      const p = parse(FinishInputSchema, use);
      if (!p.ok) return p.result;
      if (p.data.outcome === 'question' && !p.data.question)
        return toolError('INPUT_INVALID: outcome question needs a question.');
      // A pass proposal with no checked draft behind it (none, or the last check failed) proposes nothing.
      const outcome =
        scope.passId &&
        p.data.outcome === 'proposal' &&
        !(await loadDraft(ctx.env.DB, scope.orgId, scope.runId))
          ? 'cannot'
          : p.data.outcome;
      return {
        content: 'ok',
        isError: false,
        finish: {
          outcome,
          summary: p.data.summary,
          ...(p.data.question ? { question: p.data.question } : {}),
        },
      };
    }
    default:
      return toolError(`UNKNOWN_TOOL: ${use.name} is not a tool.`);
  }
}

/** The run's own capability (architecture 3b), proved afresh against the live membership and its captured revisions. */
export const proveRunAuthority = (ctx: ServiceContext, scope: ToolScope) =>
  requireCapability(ctx, scope.orgId, scope.authority);

/**
 * Runs one tool use for a run. The captured principal is re-proved first, every time: a demoted or removed
 * member fails the run (the error propagates, 0 credits). Failures inside a tool go back to the model as
 * typed `isError` results.
 */
export function createToolRunner(ctx: ServiceContext, scope: ToolScope): ToolRunner {
  return async (use) => {
    await proveRunAuthority(ctx, scope);
    try {
      return await dispatch(ctx, scope, use);
    } catch (error) {
      if (error instanceof AppError && error.status < 500) return toolError(describeError(error));
      throw error;
    }
  };
}
