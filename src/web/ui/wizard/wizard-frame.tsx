import type { ReactNode } from 'react';
import { DoneView } from '../done-view.tsx';
import { Form } from '../form.tsx';
import { DIALOG_ACTIONS } from '../overlay.tsx';
import { useFinishBeat } from './use-finish-beat.ts';
import { WizardActions } from './wizard-actions.tsx';
import type { ResultSpec } from './wizard-result.tsx';
import { WizardResultTitle } from './wizard-result.tsx';
import { WizardReview, type WizardReviewSection } from './wizard-review.tsx';
import { WizardStep } from './wizard-step.tsx';
import { WizardStepper } from './wizard-stepper.tsx';
import type { WizardModel } from './wizard-types.ts';

export interface WizardFrameReview<Id extends string> {
  /** The step that shows the review in place of the children. */
  step: Id;
  sections: readonly WizardReviewSection<Id>[];
  onEdit: (id: Id) => void;
  preview?: ReactNode;
  note?: string;
}

export interface WizardPageProps<Id extends string> {
  /** Constant: it names the job, and the page's h1, on every step. */
  title: string;
  wizard: WizardModel<Id>;
  /** A verb and a noun: "Create key". */
  finishLabel: string;
  finishTone?: 'danger';
  busy?: boolean;
  notice?: ReactNode;
  review?: WizardFrameReview<Id>;
  /** What the finish handed back: the frame becomes a DoneView md under the result's title. */
  result?: ResultSpec | undefined;
  /** Cancel only navigates away; the page guards unsaved input. */
  onCancel: () => void;
  children: ReactNode;
}

/**
 * The wizard dialog's frame in a page body: the rail from 43.5rem of frame width, the step under
 * the page's h1, Cancel, Back and Next in a row below, `WizardReview` on the review step, and a
 * DoneView md (or the key reveal) in place of the steps once the finish hands back a result.
 */
export function WizardFrame<Id extends string>({
  title,
  wizard,
  finishLabel,
  finishTone,
  busy,
  notice,
  review,
  result,
  onCancel,
  children,
}: WizardPageProps<Id>) {
  const beat = useFinishBeat(result);
  const working = Boolean(busy) || wizard.finishing || beat.holding;
  if (beat.result) {
    const r = beat.result;
    return (
      <div className="mx-auto flex w-full max-w-lg min-w-0 flex-col gap-5">
        <h1 className="text-center text-xl font-semibold text-fg-strong">
          <WizardResultTitle title={r.title} icon={r.icon} />
        </h1>
        <DoneView title={r.title} line={r.line} onDone={r.onDone} showTitle={false}>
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
        note={review.note}
      />
    ) : (
      children
    );
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <h1 className="text-xl font-semibold text-fg-strong">{title}</h1>
      <div className="@container">
        <div className="flex flex-col gap-5 @[43.5rem]:flex-row @[43.5rem]:gap-8">
          <div className="@[43.5rem]:sticky @[43.5rem]:top-[calc(4.5rem+env(safe-area-inset-top))] @[43.5rem]:self-start">
            <WizardStepper wizard={wizard} finished={beat.holding} />
          </div>
          <Form {...wizard.form} className="@container min-w-0 flex-1 @[43.5rem]:min-h-[24rem]">
            <WizardStep wizard={wizard} level={2} notice={notice}>
              {body}
            </WizardStep>
          </Form>
        </div>
      </div>
      <div className={`${DIALOG_ACTIONS} border-t border-border pt-3`}>
        <WizardActions
          wizard={wizard}
          finishLabel={finishLabel}
          {...(finishTone ? { finishTone } : {})}
          busy={working}
          keepCancel
          onCancel={onCancel}
        />
      </div>
    </div>
  );
}
