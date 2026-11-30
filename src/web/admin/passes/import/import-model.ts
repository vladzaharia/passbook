import type { SaveResult, WizardModel, WizardStepDef, WizardStepState } from '../../../ui/index.ts';

export interface ImportModelInput {
  steps: readonly WizardStepDef[];
  current: number;
  /** A done step was picked: its state is a page of its own, so the page navigates. */
  onStep: (index: number) => void;
  onBack?: (() => void) | undefined;
  /** Runs the step's action. Exactly `false` means the step is incomplete. */
  onNext?: (() => false | undefined) | undefined;
  blocked?: boolean | undefined;
  hint?: string | undefined;
  busy?: boolean | undefined;
}

/**
 * The import's wizard model. Each step is its own server state and its own page, so nothing here
 * moves between steps: the page that renders step `current` hands the model what its bar needs, and
 * every step's action is the finish of that page.
 */
export function importModel({
  steps,
  current,
  onStep,
  onBack,
  onNext,
  blocked = false,
  hint,
  busy = false,
}: ImportModelInput): WizardModel {
  const states: WizardStepState[] = steps.map((_, i) =>
    i === current ? 'current' : i < current ? 'done' : 'todo',
  );
  const indexOf = (to: number | string) =>
    typeof to === 'number' ? to : steps.findIndex((s) => s.id === to);
  const go = (to: number | string) => {
    const at = indexOf(to);
    if (at >= 0 && at < current) onStep(at);
  };
  const noop = () => undefined;
  const formId = 'import-step';
  return {
    steps: steps.map((s, i) => ({ ...s, state: states[i] ?? 'todo' })),
    mode: 'create',
    index: current,
    id: steps[current]?.id ?? '',
    first: !onBack,
    last: true,
    go,
    jump: go,
    next: noop,
    back: onBack ?? noop,
    blocked,
    hint,
    errors: {},
    formError: undefined,
    clearServer: noop,
    primary: 'finish',
    finishing: busy,
    form: {
      id: formId,
      invalid: blocked,
      blockedHint: hint,
      onInvalid: noop,
      onValid: (): Promise<SaveResult> | undefined =>
        onNext?.() === false ? Promise.resolve('refused') : undefined,
      onInput: noop,
    },
    lockedReason: undefined,
    frame: {
      steps,
      states,
      current,
      onStep: go,
      skipped: [],
      onBack,
      formId,
      nextDisabled: blocked,
      nextHint: hint,
      busy,
      formError: undefined,
      onBlocked: noop,
    },
    motion: { key: 0, direction: 1 },
    reset: noop,
  };
}
