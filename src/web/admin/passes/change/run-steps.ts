import type { BroadcastDto } from '@/shared/contracts/broadcasts.ts';
import { changeActionOf } from '@/shared/contracts/broadcasts-change.ts';
import type { WizardStaged } from '../../../ui/index.ts';
import { CHANGE_COPY as C } from './copy.ts';
import type { ChangeStepId } from './steps.ts';

export type RunStepId = ChangeStepId | 'run';

/**
 * The run behind the wizard's rail: Change, Holders and Review are behind it (a void skipped
 * Holders); the run is the current step until it ends.
 */
export function runWizard(b: BroadcastDto, ended: boolean, soon: boolean): WizardStaged<RunStepId> {
  const action = changeActionOf(b.patch);
  const void_ = action === 'void';
  const change =
    action === 'void'
      ? C.kinds.void
      : action === 'design'
        ? C.kinds.design
        : C.fields.count(Object.keys(b.patch).length);
  const heading = soon ? C.run.starting : (C.run.states[b.state] ?? b.state);
  const steps = [
    { id: 'change', title: C.steps.change, heading: C.headings.change, summary: change },
    {
      id: 'holders',
      title: C.steps.holders,
      heading: C.headings.holders,
      summary: b.notify ? C.holders.tell : C.holders.quiet,
      ...(void_ ? { skip: true } : {}),
    },
    {
      id: 'review',
      title: C.steps.review,
      heading: C.headings.review,
      summary: C.passes(b.counts.targeted),
    },
    { id: 'run', title: C.run.step, heading, ...(ended ? { summary: heading } : {}) },
  ] as const;
  const index = 3;
  return {
    steps: steps.map((d, i) => ({
      ...d,
      state:
        i === index ? (ended ? 'done' : 'current') : 'skip' in d && d.skip ? 'skipped' : 'done',
      ...(i === index ? {} : { locked: true }),
    })),
    lockedReason: C.run.locked,
    mode: 'create',
    index,
    id: 'run',
    last: true,
    finishing: false,
    motion: { key: index, direction: 1 },
    formError: undefined,
    go: () => undefined,
  };
}
