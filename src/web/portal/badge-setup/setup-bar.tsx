import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY, SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { Button } from '../../ui/index.ts';
import type { StepId } from './derive.ts';

/**
 * Not me or Skip, Back, then the step's forward button; Next is never hard-disabled.
 * A phone stacks them reversed, so every step reads forward, Back, then the quiet action.
 */
export function SetupBar({
  id,
  canNotMe,
  canBack,
  blocked,
  busy,
  onBack,
  onNext,
  onSkip,
  onNotMe,
  formId,
}: {
  id: StepId;
  canNotMe: boolean;
  canBack: boolean;
  blocked: boolean;
  busy: boolean;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
  onNotMe: () => void;
  formId: string;
}) {
  const optional = id === 'wallet' || id === 'app';
  return (
    <>
      {id === 'done' && canNotMe ? (
        <Button variant="ghost" className="me-auto" onClick={onNotMe}>
          {SCAN_BADGE_COPY.notMe}
        </Button>
      ) : null}
      {optional ? (
        <Button variant="ghost" onClick={onSkip}>
          {COPY.skip}
        </Button>
      ) : null}
      {canBack && id !== 'done' ? (
        <Button variant="outline" onClick={onBack}>
          {COPY.back}
        </Button>
      ) : null}
      {id === 'pin' ? (
        <Button
          key="submit"
          type="submit"
          form={formId}
          loading={busy}
          aria-disabled={blocked || undefined}
        >
          {BADGE_SETUP_COPY.setPin}
        </Button>
      ) : (
        <Button
          key="next"
          type="button"
          aria-disabled={blocked || undefined}
          onClick={() => {
            if (blocked) return;
            onNext();
          }}
        >
          {id === 'done' ? COPY.done : COPY.next}
        </Button>
      )}
    </>
  );
}
