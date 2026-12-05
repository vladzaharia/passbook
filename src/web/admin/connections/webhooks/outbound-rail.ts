import type { WizardStepDef } from '../../../ui/wizard/wizard-types.ts';

export const OUTBOUND_STEPS = [
  { id: 'where', title: 'Endpoint', heading: 'Where to send' },
  { id: 'events', title: 'Events', heading: 'Choose events' },
  { id: 'review', title: 'Review', heading: 'Check and add' },
] as const satisfies readonly WizardStepDef[];

export type OutboundStepId = (typeof OUTBOUND_STEPS)[number]['id'];

/** The rail with what was chosen under each step. */
export const outboundRail = (
  summaries: Partial<Record<OutboundStepId, string | undefined>>,
): WizardStepDef<OutboundStepId>[] =>
  OUTBOUND_STEPS.map((s) => ({ ...s, summary: summaries[s.id] }));
