import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { runAssistant } from '../modules/assistant/loop/run.ts';
import type { AssistantRunParams } from '../modules/assistant/loop/types.ts';
import type { AppEnv } from '../platform/env.ts';

export type { AssistantRunParams };

/** The pass assistant's loop (architecture D5). Owner: assistant module. */
export class AssistantRun extends WorkflowEntrypoint<AppEnv, AssistantRunParams> {
  override async run(event: WorkflowEvent<AssistantRunParams>, step: WorkflowStep): Promise<void> {
    await runAssistant(this.env, event.payload, step, this.ctx);
  }
}
