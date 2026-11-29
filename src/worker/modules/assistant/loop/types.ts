import type { Clock } from '../../../platform/clock.ts';
import type { RunOutcome } from '../repo-runs.ts';
import type { applyCreate, createToolRunner } from '../tools/index.ts';

export interface AssistantRunParams {
  orgId: string;
  runId: string;
}

/** What the loop does not own, injected so tests need no network, timers or real tools. */
export interface LoopDeps {
  clock?: Clock;
  /** Waits between model retries (2 s, 8 s); tests pass a recorder. */
  sleep?: (ms: number) => Promise<void>;
  createTools?: (
    ...args: Parameters<typeof createToolRunner>
  ) => ReturnType<typeof createToolRunner>;
  apply?: (...args: Parameters<typeof applyCreate>) => ReturnType<typeof applyCreate>;
}

/** How a run ends. `apply` asks for the create apply (the draft is kept when the run stops early). */
export interface End {
  outcome: RunOutcome;
  stopReason: string;
  apply?: boolean;
  /** Set when a call's usage is unknown: its worst case goes to the platform budget, not the org. */
  worstCaseMicros?: number;
  interim?: string;
}

export type TurnResult =
  | { next: 'tools' }
  | { next: 'continue' }
  | { next: 'stop' }
  | { next: 'end'; end: End };

export type ToolsResult = { next: 'turn' } | { next: 'stop' } | { next: 'end'; end: End };

export const OUT_OF_CREDITS = 'Ran out of credits for this run';

export type ContextResult =
  | { next: 'go'; orgContext: string }
  | { next: 'stop' }
  | { next: 'end'; end: End };

export type ApplyStep = { next: 'stop' } | { next: 'end'; end: End };
