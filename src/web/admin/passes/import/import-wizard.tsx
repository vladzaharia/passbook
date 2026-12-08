import type { ReactNode } from 'react';
import type { PassImportDto } from '@/shared/contracts/pass-imports.ts';
import { IMPORT_COPY as C } from '@/shared/copy/imports.ts';
import { useDocumentTitle } from '../../../lib/route-focus.tsx';
import {
  Badge,
  type ResultSpec,
  useBlockedSubmit,
  WizardButtons,
  WizardFrame,
  type WizardFrameReview,
} from '../../../ui/index.ts';
import { useTemplate } from '../../templates/api.ts';
import { stateOfImport } from './match-model.ts';
import { matchedOf } from './match-summary.tsx';
import { stateBadge } from './state-tone.ts';
import { type ImportStepId, type ImportSummary, importModel } from './steps.ts';

/** The rail's values for the steps behind `imp`: the file, the matched fields, the rows checked. */
export function useImportSummary(imp: PassImportDto, orgId: string): ImportSummary {
  const template = useTemplate(imp.templateId, orgId);
  const { counts } = imp;
  const matched =
    template.data && imp.plan
      ? matchedOf(stateOfImport(imp, template.data.inputSchema))
      : undefined;
  return {
    source: imp.source.name,
    match: matched ? C.rail.matched(matched.n, matched.m) : undefined,
    check: counts ? C.rail.checked(counts.rows - counts.errors, counts.errors) : undefined,
    issue: counts ? C.rail.issued(counts.create + counts.update) : undefined,
  };
}

/** A refused Next: focuses the first invalid control and announces why, like the kit's frame. */
export type ImportBlocked = ReturnType<typeof useBlockedSubmit<HTMLDivElement>>;
export const useImportBlocked = () => useBlockedSubmit<HTMLDivElement>();

/**
 * The import's page wizard on the kit frame: the same four steps, headings and summaries on every
 * one of them. Each step is its own state of the import, so the model is staged and each step
 * brings its own bar.
 */
export function ImportWizard({
  index,
  summary = {},
  onStep,
  bar,
  review,
  result,
  aside,
  asideLabel,
  asideQuiet,
  busy,
  locked,
  imp,
  blocked,
  onCancel,
  children,
}: {
  index: number;
  summary?: ImportSummary | undefined;
  onStep: (step: number) => void;
  /** The step's own Cancel, Back and Next. */
  bar: ReactNode;
  review?: WizardFrameReview<ImportStepId>;
  result?: ResultSpec | undefined;
  aside?: ReactNode;
  asideLabel?: string;
  asideQuiet?: boolean;
  busy?: boolean;
  /** A run is in progress: the steps behind it cannot be entered. */
  locked?: boolean;
  /** The import in view: its state badge leads the step and its name is the document title. */
  imp?: PassImportDto;
  blocked?: ImportBlocked;
  onCancel: () => void;
  children: ReactNode;
}) {
  useDocumentTitle(imp?.source.name ?? C.title);
  const badge = imp ? stateBadge(imp) : undefined;
  return (
    <WizardFrame
      title={C.title}
      wizard={importModel(index, summary, onStep, locked)}
      bar={bar}
      review={review}
      result={result}
      aside={aside}
      asideLabel={asideLabel}
      asideQuiet={asideQuiet}
      busy={busy}
      onCancel={onCancel}
    >
      <div ref={blocked?.ref} data-tour="im-wizard" className="flex flex-col gap-5">
        {badge ? (
          <div>
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </div>
        ) : null}
        {children}
        {blocked?.live}
      </div>
    </WizardFrame>
  );
}

/** Cancel, Back and the primary of one step. */
export function ImportBar({
  label,
  blocked,
  hint,
  working,
  tone,
  onCancel,
  onBack,
  onNext,
  onBlocked,
}: {
  label: string;
  blocked?: boolean | undefined;
  hint?: string | undefined;
  working?: boolean | undefined;
  tone?: 'danger';
  onCancel: () => void;
  onBack?: (() => void) | undefined;
  onNext: (() => void) | undefined;
  /** A press while blocked. */
  onBlocked?: (() => void) | undefined;
}) {
  return (
    <WizardButtons
      keepCancel
      first={!onBack}
      label={label}
      tone={tone}
      blocked={blocked}
      hint={hint}
      working={working}
      onCancel={onCancel}
      onBack={onBack}
      onNext={onNext}
      onBlocked={onBlocked ?? (() => undefined)}
    />
  );
}
