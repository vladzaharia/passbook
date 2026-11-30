import type { ReactNode } from 'react';
import { IMPORT_COPY as C } from '@/shared/copy/imports.ts';
import { orgPath } from '../../../lib/scope.ts';
import { type ResultSpec, WizardFrame } from '../../../ui/index.ts';
import { WizardCrumbs } from '../wizard-crumbs.tsx';
import { importModel } from './import-model.ts';
import { type ImportSummary, importSteps, type STEP } from './steps.ts';

/** What the rail shows under the steps behind `imp`: the file, the rows, the plan. */
export function summaryOf(imp: {
  source: { name: string };
  counts: { rows: number; create: number; update: number } | null;
}): ImportSummary {
  const { counts } = imp;
  return {
    source: imp.source.name,
    match: counts ? C.match.rowsCount(counts.rows) : undefined,
    check: counts ? `${counts.create + counts.update} to issue` : undefined,
  };
}

/**
 * The import's page wizard on the shared frame: the same four steps, headings and summaries on
 * every one of them. Each step is its own state of the import (the file is a page of its own), so
 * the step passes only what its bar needs. `name` is the source's, absent before there is one.
 */
export function ImportWizard({
  orgId,
  name,
  current,
  summary,
  onStep,
  onCancel,
  onBack,
  onNext,
  nextLabel,
  nextDisabled,
  nextHint,
  busy,
  aside,
  asideLabel,
  asideQuiet,
  result,
  children,
}: {
  orgId: string;
  name?: string | undefined;
  current: (typeof STEP)[keyof typeof STEP];
  summary?: ImportSummary | undefined;
  onStep: (index: number) => void;
  onCancel: () => void;
  onBack?: () => void;
  onNext?: (() => false | undefined) | undefined;
  nextLabel: string;
  nextDisabled?: boolean | undefined;
  nextHint?: string | undefined;
  busy?: boolean | undefined;
  aside?: ReactNode;
  asideLabel?: string;
  asideQuiet?: boolean;
  /** The run's end: the frame shows it as a DoneView in place of the steps. */
  result?: ResultSpec | undefined;
  children: ReactNode;
}) {
  const title = name ?? C.title;
  const wizard = importModel({
    steps: importSteps(summary),
    current,
    onStep,
    onBack,
    onNext,
    blocked: nextDisabled,
    hint: nextHint,
    busy,
  });
  return (
    <>
      <WizardCrumbs
        title={title}
        items={[
          { label: 'Passes', to: orgPath(orgId, '/passes') },
          ...(name
            ? [{ label: 'Import', to: orgPath(orgId, '/passes/import') }, { label: name }]
            : [{ label: 'Import' }]),
        ]}
      />
      <WizardFrame
        title={title}
        wizard={wizard}
        finishLabel={nextLabel}
        busy={busy}
        aside={aside}
        {...(asideLabel ? { asideLabel } : {})}
        {...(asideQuiet ? { asideQuiet } : {})}
        onCancel={onCancel}
        result={result}
      >
        {children}
      </WizardFrame>
    </>
  );
}
