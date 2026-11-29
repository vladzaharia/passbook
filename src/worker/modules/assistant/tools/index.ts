import type { ServiceContext } from '../../../platform/service-context.ts';
import type { ApplyResult, ToolRunner, ToolScope } from './types.ts';

export type * from './types.ts';

// Signatures part L imports. The bodies land in the next commits.
export function createToolRunner(_ctx: ServiceContext, _scope: ToolScope): ToolRunner {
  throw new Error('createToolRunner: not implemented yet');
}

export function applyCreate(_ctx: ServiceContext, _scope: ToolScope): Promise<ApplyResult> {
  throw new Error('applyCreate: not implemented yet');
}
