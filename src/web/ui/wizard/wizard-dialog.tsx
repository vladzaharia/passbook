import type { ReactNode } from 'react';
import { Dialog, DialogContent } from '../dialog.tsx';
import { useOnClose } from '../dialog-close.ts';
import type { FieldConvention } from '../field.tsx';
import { Form } from '../form.tsx';
import { useFinishBeat } from './use-finish-beat.ts';
import { WizardActions } from './wizard-actions.tsx';
import { ResultDialogContent, type ResultSpec } from './wizard-result.tsx';
import { WizardStep } from './wizard-step.tsx';
import { WizardStepper } from './wizard-stepper.tsx';
import type { WizardModel } from './wizard-types.ts';

export interface WizardDialogProps<Id extends string> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Constant: it names the job, and the dialog, on every step. */
  title: string;
  wizard: WizardModel<Id>;
  /** Unsaved input: Esc, an outside click and the X ask first. Cancel discards at once. */
  dirty?: boolean;
  /** A verb and a noun: "Create key". */
  finishLabel: string;
  /** The finish is hard to take back. */
  finishTone?: 'danger';
  busy?: boolean;
  /** At the top of the current step: a warning Callout (a stale revision). */
  notice?: ReactNode;
  /** Runs each time the dialog closes, however it closed. */
  onClose?: () => void;
  /**
   * What the finish handed back. The last marker ticks, then 320 ms later (at once under reduced
   * motion) the dialog narrows to md, takes the result's title, drops the X,
   * and ignores Esc and outside clicks until the body's own Done.
   */
  result?: ResultSpec | undefined;
  /**
   * How fields mark themselves. `required` (default) stars the required ones; `optional` drops
   * the star and each optional field says "Optional". Set it once the wizard marks its optional
   * fields.
   */
  convention?: FieldConvention;
  /** The current step's body. */
  children: ReactNode;
}

/**
 * The wizard in an xl dialog: steps on a rail beside the step (compact above it when the frame is
 * narrow), a footer of Cancel, Back and Next, and a result in place of the steps when one arrives.
 */
export function WizardDialog<Id extends string>({
  open,
  onOpenChange,
  title,
  wizard,
  dirty,
  finishLabel,
  finishTone,
  busy,
  notice,
  onClose,
  result,
  convention,
  children,
}: WizardDialogProps<Id>) {
  const beat = useFinishBeat(result);
  const working = Boolean(busy) || wizard.finishing || beat.holding;
  const afterClose = useOnClose(open, onClose);
  if (beat.result) {
    return (
      <Dialog open={open} onOpenChange={() => undefined}>
        <ResultDialogContent result={beat.result} onCloseAutoFocus={afterClose} />
      </Dialog>
    );
  }
  const close = () => onOpenChange(false);
  return (
    <Dialog
      open={open}
      dirty={dirty}
      onOpenChange={(o) => (o ? onOpenChange(true) : working ? undefined : close())}
    >
      <DialogContent
        size="xl"
        // One height per breakpoint (header, a 32rem body, footer): the footer stays put between
        // steps and the body scrolls inside. Phones are full screen already.
        className="sm:h-[min(40rem,calc(92dvh-1rem))]"
        title={title}
        onCloseAutoFocus={afterClose}
        footer={
          <WizardActions
            wizard={wizard}
            finishLabel={finishLabel}
            {...(finishTone ? { finishTone } : {})}
            busy={working}
            onCancel={close}
          />
        }
      >
        <div className="@container min-h-full">
          <div className="flex min-h-full flex-col gap-5 @[43.5rem]:flex-row @[43.5rem]:gap-0">
            {/* The rail column runs the body's full height, so a short step leaves no dead strip. */}
            <div className="@[43.5rem]:border-r @[43.5rem]:border-border @[43.5rem]:pr-8">
              <div className="@[43.5rem]:sticky @[43.5rem]:top-0">
                <WizardStepper wizard={wizard} finished={beat.holding} />
              </div>
            </div>
            {/* Enter in a field presses the footer's Next: it is the form's default button. */}
            <Form {...wizard.form} className="@container min-w-0 flex-1 @[43.5rem]:pl-8">
              <WizardStep wizard={wizard} convention={convention} notice={notice}>
                {children}
              </WizardStep>
            </Form>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
