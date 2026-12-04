import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY, SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { Button } from '../../ui/index.ts';
import type { StepId } from './derive.ts';

/** Back, Not me, Skip and the step's forward button; Next is never hard-disabled. */
export function SetupBar({
  id,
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
  canBack: boolean;
  blocked: boolean;
  busy: boolean;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
  onNotMe: () => void;
  formId: string;
}) {
  const notMe = id === 'code' || id === 'pin' || id === 'done';
  const optional = id === 'wallet' || id === 'app';
  return (
    <>
      {notMe ? (
        <Button variant="ghost" className="me-auto" onClick={onNotMe}>
          {SCAN_BADGE_COPY.notMe}
        </Button>
      ) : null}
      {canBack && id !== 'done' ? (
        <Button variant="outline" onClick={onBack}>
          {COPY.back}
        </Button>
      ) : null}
      {optional ? (
        <Button variant="ghost" onClick={onSkip}>
          {COPY.skip}
        </Button>
      ) : null}
      {id === 'pin' ? (
        <Button type="submit" form={formId} loading={busy} aria-disabled={blocked || undefined}>
          {BADGE_SETUP_COPY.setPin}
        </Button>
      ) : (
        <Button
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
