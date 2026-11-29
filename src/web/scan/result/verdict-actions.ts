import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_VERDICT_COPY } from '../../../shared/copy/scan-verdict.ts';
import type { ScanOutcome } from '../machine/types.ts';

export type VerdictActionId = 'letIn' | 'askManager' | 'turnAway' | 'dismiss' | 'tryAgain';

const LABELS: Record<VerdictActionId, string> = {
  letIn: SCAN_COPY.actions.letIn,
  askManager: SCAN_COPY.actions.askManager,
  turnAway: SCAN_VERDICT_COPY.turnAway,
  dismiss: SCAN_VERDICT_COPY.dismiss,
  tryAgain: SCAN_COPY.actions.tryAgain,
};

/** The buttons a verdict may offer, from the server's flags and the reason only. */
export function verdictActions(o: ScanOutcome): { id: VerdictActionId; label: string }[] {
  const ids: VerdictActionId[] =
    o.kind === 'heads_up'
      ? o.reason === 'needs_approval'
        ? ['turnAway', 'askManager']
        : o.overridable
          ? ['turnAway', 'letIn']
          : ['turnAway']
      : o.kind === 'refused'
        ? o.overridable
          ? ['dismiss', 'letIn']
          : ['dismiss']
        : o.kind === 'system'
          ? ['tryAgain']
          : [];
  return ids.map((id) => ({ id, label: LABELS[id] }));
}
