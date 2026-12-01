import type { RunKind } from '../repo-runs.ts';
import type { RunAuthority } from './authority.ts';

/** A tool call as the model sent it. `input` is unchecked until the tool parses it. */
export interface ToolUse {
  id: string;
  name: string;
  input: unknown;
}

/** The `finish` tool input (architecture 2b). */
export interface FinishInput {
  outcome: 'created' | 'proposal' | 'question' | 'cannot';
  summary: string;
  question?: string;
}

/** Tool output goes back to the model as data. Errors are results with `isError`, never thrown. */
export interface ToolResult {
  content: string;
  isError: boolean;
  /** Set only by `finish`: the loop ends the run. */
  finish?: FinishInput;
}

/** What a run is bound to. orgId is never a tool parameter; it comes from here. */
export interface ToolScope {
  runId: string;
  orgId: string;
  /** The captured principal, re-validated at every tool step and at apply. Never a session. */
  authority: RunAuthority;
  kind: RunKind;
  /** The run's target template, or null for a new template. */
  templateId: string | null;
  /** The run's target Test pass, set only for a pass run. */
  passId?: string | null;
}

export type ToolRunner = (use: ToolUse) => Promise<ToolResult>;

/** What `applyCreate` made. `passId` is null when the principal lacks `passes:operate`. */
export interface ApplyResult {
  templateId: string;
  /** Null when the member cannot review and publish: the run ends at the template. */
  releaseId: string | null;
  passId: string | null;
}
