import { type ReactNode, useEffect, useRef } from 'react';
import { useMediaQuery } from '../../lib/media.ts';
import { DoneView } from '../done-view.tsx';
import type { FieldConvention } from '../field.tsx';
import { Form } from '../form.tsx';
import { DIALOG_ACTIONS } from '../overlay.tsx';
import { Breadcrumbs, type Crumb, useScopedCrumbs } from '../page-header.tsx';
import { WizardStage } from '../wizard-stage.tsx';
import { useFinishBeat } from './use-finish-beat.ts';
import { WizardActions, type WizardBarAction } from './wizard-actions.tsx';
import type { ResultSpec } from './wizard-result.tsx';
import { doneProps, WizardResultTitle } from './wizard-result.tsx';
import {
  type ReviewConsequence,
  WizardReview,
  type WizardReviewSection,
} from './wizard-review.tsx';
import { WizardStep } from './wizard-step.tsx';
import { WizardStepper } from './wizard-stepper.tsx';
import type { WizardModel, WizardStaged } from './wizard-types.ts';

export interface WizardFrameReview<Id extends string> {
  /** The step that shows the review in place of the children. */
  step: Id;
  sections: readonly WizardReviewSection<Id>[];
  onEdit: (id: Id) => void;
  preview?: ReactNode;
  consequences?: readonly ReviewConsequence[];
}

interface WizardPageBase<Id extends string> {
  /** Constant: it names the job, and the page's h1, on every step. */
  title: string;
  /** Where the wizard sits: Passes › New. The console scope leads, as on PageHeader. */
  breadcrumbs?: readonly Crumb[];
  /** Under the h1, as PageHeader's `meta`: the object's state (a run's status pill). */
  badge?: ReactNode;
  finishTone?: 'danger';
  busy?: boolean;
  notice?: ReactNode;
  /** `required` (default) stars required fields; `optional` drops the star for an "Optional" suffix. */
  convention?: FieldConvention;
  review?: WizardFrameReview<Id>;
  /** What the finish handed back: the frame becomes a DoneView md under the result's title. */
  result?: ResultSpec | undefined;
  /** Live preview or summary: a stage right of the steps at 1024 and up, hidden below. */
  aside?: ReactNode;
  asideLabel?: string;
  asideQuiet?: boolean;
  /** The page's own actions beside Back and Next; on a phone they and Cancel share a menu. */
  barMenu?: readonly WizardBarAction[] | undefined;
  /** Cancel only navigates away; the page guards unsaved input. */
  onCancel: () => void;
  children: ReactNode;
}

export type WizardPageProps<Id extends string> = WizardPageBase<Id> &
  (
    | {
        wizard: WizardModel<Id>;
        /** A verb and a noun: "Create key". */
        finishLabel: string;
        /** The page's own actions in place of Cancel, Back and Next (a run's Stop, a result's choices). */
        bar?: ReactNode;
      }
    | {
        /** A staged page has no form to submit: it brings its own `bar`. */
        wizard: WizardStaged<Id>;
        finishLabel?: undefined;
        bar: ReactNode;
      }
  );

/**
 * The wizard dialog's frame in a page body: the rail from 43.5rem of frame width, the step under
 * the page's h1, Cancel, Back and Next in a row below, `WizardReview` on the review step, and a
 * DoneView md (or the key reveal) in place of the steps once the finish hands back a result.
 */
export function WizardFrame<Id extends string>({
  title,
  breadcrumbs,
  badge,
  wizard,
  finishLabel,
  bar,
  finishTone,
  busy,
  notice,
  convention,
  review,
  result,
  aside,
  asideLabel = 'Preview',
  asideQuiet,
  barMenu,
  onCancel,
  children,
}: WizardPageProps<Id>) {
  const beat = useFinishBeat(result);
  const crumbs = useScopedCrumbs(breadcrumbs);
  const trail = crumbs?.length ? <Breadcrumbs items={crumbs} /> : null;
  const staged = useMediaQuery('(min-width: 1024px)') && Boolean(aside);
  const heading = useRef<HTMLHeadingElement>(null);
  const showing = Boolean(beat.result);
  // The form is gone: focus would fall to the body, so the result's title takes it.
  useEffect(() => {
    if (showing) heading.current?.focus({ preventScroll: true });
  }, [showing]);
  const full = 'form' in wizard ? wizard : null;
  const working = Boolean(busy) || wizard.finishing || beat.holding;
  if (beat.result) {
    const r = beat.result;
    return (
      <div className="mx-auto flex w-full max-w-lg min-w-0 flex-col gap-5">
        {trail}
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-center text-xl font-semibold text-fg-strong outline-none"
        >
          <WizardResultTitle title={r.title} icon={r.icon} />
        </h1>
        <DoneView {...doneProps(r)} showTitle={false}>
          {r.body}
        </DoneView>
      </div>
    );
  }
  const body =
    review && wizard.id === review.step ? (
      <WizardReview
        level={3}
        sections={review.sections}
        onEdit={review.onEdit}
        preview={review.preview}
        consequences={review.consequences}
      />
    ) : (
      children
    );
  const step = (
    <WizardStep wizard={wizard} level={2} convention={convention} notice={notice}>
      {body}
    </WizardStep>
  );
  const stepClass = '@container min-w-0 flex-1 @[43.5rem]:min-h-[32rem]';
  const stepBody = full ? (
    <Form {...full.form} className={stepClass}>
      {step}
    </Form>
  ) : (
    <div className={stepClass}>{step}</div>
  );
  return (
    <div
      data-staged={staged || undefined}
      className={`flex min-w-0 flex-col gap-5${staged ? ' wl-wizard' : ''}`}
    >
      <div className="flex min-w-0 flex-col gap-3">
        {trail}
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-fg-strong">{title}</h1>
          {/* Under the title, as PageHeader's meta. */}
          {badge ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-fg-muted">
              {badge}
            </div>
          ) : null}
        </div>
      </div>
      <div className="@container">
        <div className="flex flex-col gap-5 @[43.5rem]:flex-row @[43.5rem]:gap-8">
          <div className="@[43.5rem]:sticky @[43.5rem]:top-[calc(4.5rem+env(safe-area-inset-top))] @[43.5rem]:self-start">
            <WizardStepper wizard={wizard} finished={beat.holding} />
          </div>
          {stepBody}
        </div>
      </div>
      <div className={`${DIALOG_ACTIONS} border-t border-border pt-3`}>
        {bar ??
          (full ? (
            <WizardActions
              wizard={full}
              finishLabel={finishLabel ?? ''}
              {...(finishTone ? { finishTone } : {})}
              busy={working}
              keepCancel
              menu={barMenu}
              onCancel={onCancel}
            />
          ) : null)}
      </div>
      {staged ? (
        <WizardStage label={asideLabel} quiet={asideQuiet}>
          {aside}
        </WizardStage>
      ) : null}
    </div>
  );
}
