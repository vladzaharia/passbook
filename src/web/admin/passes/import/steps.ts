import type { WizardStaged, WizardStepDef } from '../../../ui/index.ts';

export const IMPORT_STEPS = [
  { id: 'source', title: 'Source', heading: 'Add the file' },
  { id: 'match', title: 'Match', heading: 'Match the columns' },
  { id: 'check', title: 'Check', heading: 'Check the rows' },
  { id: 'issue', title: 'Issue', heading: 'Issue the passes' },
] as const satisfies readonly WizardStepDef[];

export type ImportStepId = (typeof IMPORT_STEPS)[number]['id'];

export const STEP = { source: 0, match: 1, check: 2, issue: 3 } as const;

/** What the rail says under a step that is done: the values chosen, never a description. */
export type ImportSummary = Partial<Record<ImportStepId, string | undefined>>;

/** The rail's model: the steps follow the import's own state, so there is no form to submit. */
export function importModel(
  index: number,
  summary: ImportSummary,
  onStep: (step: number) => void,
  locked = false,
): WizardStaged<ImportStepId> {
  const steps = IMPORT_STEPS.map((s, i) => ({
    ...s,
    summary: i < index ? summary[s.id] : undefined,
    ...(locked && i < index ? { locked: true } : {}),
    state: i === index ? ('current' as const) : i < index ? ('done' as const) : ('todo' as const),
  }));
  return {
    steps,
    mode: 'create',
    index,
    id: IMPORT_STEPS[index]?.id ?? 'source',
    last: index === STEP.issue,
    finishing: false,
    motion: { key: index, direction: 1 },
    formError: undefined,
    go: (to) => onStep(typeof to === 'number' ? to : STEP[to]),
  };
}
