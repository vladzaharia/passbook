import { AppError } from '../../../platform/errors-core.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { requireOrgCapability } from '../../orgs/access.ts';
import { authorizeTemplateWrite } from '../../templates/access.ts';
import { checkDraft, setTestInput } from './draft.ts';
import {
  CheckDraftInput,
  FinishInputSchema,
  GetBlueprintInput,
  GetTemplateInput,
  SetTestInputInput,
} from './inputs.ts';
import { getBlueprint, getTemplate } from './read.ts';
import { describeError, toolError } from './results.ts';
import type { ToolResult, ToolRunner, ToolScope, ToolUse } from './types.ts';

export { applyCreate } from './apply.ts';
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

async function dispatch(ctx: ServiceContext, scope: ToolScope, use: ToolUse): Promise<ToolResult> {
  switch (use.name) {
    case 'get_blueprint': {
      const p = parse(GetBlueprintInput, use);
      return p.ok ? getBlueprint(ctx, scope, p.data.id) : p.result;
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
      return {
        content: 'ok',
        isError: false,
        finish: {
          outcome: p.data.outcome,
          summary: p.data.summary,
          ...(p.data.question ? { question: p.data.question } : {}),
        },
      };
    }
    default:
      return toolError(`UNKNOWN_TOOL: ${use.name} is not a tool.`);
  }
}

/**
 * The run's own capability (architecture 3b): templates author for create and modify, proved afresh. A
 * person is proved by the live membership alone, because the run outlives any console session; a key is
 * proved by the full template authority.
 */
export async function proveRunAuthority(ctx: ServiceContext, scope: ToolScope): Promise<void> {
  if (scope.auth.kind === 'session') {
    await requireOrgCapability(ctx, scope.auth.userId, scope.orgId, 'templates:author');
    return;
  }
  await authorizeTemplateWrite(ctx, scope.auth, scope.orgId, 'templates:author');
}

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
