import type { Mode } from '../../../shared/contracts/common.ts';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { Button } from '../../ui/button.tsx';
import { fill, UI_COPY } from '../ui/copy.ts';
import { StageCard } from '../ui/stage-card.tsx';

/** A pairing link was opened: show who this would be before consuming anything. */
export function PairConfirm({
  scannerName,
  sessionName,
  orgName,
  mode,
  onPair,
  onCancel,
  error,
  busy,
}: {
  scannerName: string;
  /** The session the device joins; a legacy scanner has none, so its own name stands in. */
  sessionName?: string | null;
  orgName: string;
  mode?: Mode;
  onPair: () => void;
  onCancel: () => void;
  error?: string | null;
  busy?: boolean;
}) {
  return (
    <StageCard
      state="pair-confirm"
      title={fill(UI_COPY.confirmTitle, { session: sessionName ?? scannerName })}
      scene="wave"
      lede={fill(UI_COPY.confirmLine, { org: orgName, mode: mode === 'test' ? 'Test' : 'Live' })}
      lineError={error ?? undefined}
      testId="scan-pair-confirm"
    >
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" size="lg" onClick={onCancel}>
          {SCAN_COPY.actions.cancel}
        </Button>
        <Button size="lg" loading={busy} onClick={onPair}>
          {SCAN_COPY.actions.join}
        </Button>
      </div>
    </StageCard>
  );
}
