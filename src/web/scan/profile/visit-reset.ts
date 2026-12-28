import type { ScanApi } from '../api/scan-api.ts';
import type { beginProtectedTap } from '../input/protected-tap.ts';
import type { ActBody, ClockPort } from '../machine/ports.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import type { Resume, VisitScreen } from './visit-controller.ts';

export type ResetResult = { step: 'continue'; continuation: string } | { step: 'cancel' };
type Operation = { actionId: string; idempotencyKey: string };
type ResetInput = {
  api: Pick<ScanApi, 'bindProfileResetTarget' | 'cancelPresentation'>;
  body: ActBody;
  operation: Operation;
  signal: AbortSignal;
  clock: ClockPort;
  sameCard: (operation: Operation, ready: () => void) => ReturnType<typeof beginProtectedTap>;
  publish: (screen: VisitScreen) => void;
  finish: (resume: Resume | null) => void;
  screen: () => VisitScreen | null;
  release: () => void;
  hold: () => boolean;
  hasClaim: () => boolean;
  presentation: () => string | undefined;
  setPresentation: (value?: string) => void;
};

export function createVisitReset(input: ResetInput) {
  const {
    api,
    body,
    operation,
    signal,
    clock,
    sameCard,
    publish,
    finish,
    screen: current,
    release,
    hold,
    hasClaim,
    presentation: proof,
    setPresentation,
  } = input;
  let resetTried = false;
  const available = () =>
    !resetTried &&
    (!!proof() ||
      ('tag' in body.input &&
        !!body.input.tag.ndef &&
        !body.input.tag.incomplete &&
        !!body.input.tag.uid &&
        !body.input.tag.uidRandom &&
        body.input.tag.source !== 'keyboard'));
  const open = () => {
    if (current()?.step !== 'desk' || !available()) return;
    resetTried = true;
    publish({ step: 'opening' });
    void (async () => {
      try {
        if (!proof()) {
          release();
          const receipt = await sameCard(operation, () => {
            if (!signal.aborted) publish({ step: 'tap' });
          });
          if (signal.aborted) return;
          if (!hold()) return finish(null);
          if (receipt.state !== 'reserved' || receipt.expiresAt <= clock.now()) {
            publish({ step: 'desk', resetUnavailable: true });
            return;
          }
          setPresentation(receipt.presentation);
        }
        const presentation = proof();
        if (!presentation) return finish(null);
        publish({ step: 'opening' });
        const target = await api.bindProfileResetTarget({ presentation, ...operation }, { signal });
        if (!signal.aborted && presentation === proof()) publish({ step: 'reset', ...target });
      } catch {
        if (signal.aborted) return;
        const presentation = proof();
        if (presentation) {
          void api
            .cancelPresentation(presentation)
            .catch(() => logNativeCode('scan.presentation_cancel_failed'));
          setPresentation(undefined);
        }
        if (!hasClaim() && !hold()) return finish(null);
        publish({ step: 'desk', resetUnavailable: true });
      }
    })();
  };
  const complete = (result: ResetResult) => {
    const screen = current();
    const presentation = proof();
    if (screen?.step !== 'reset' || !presentation) return;
    if (result.step === 'continue')
      finish({ continuation: result.continuation, presentation, actionId: screen.actionId });
    else finish(null);
  };
  return { available, open, complete };
}
