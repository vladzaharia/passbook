import type { ScanHelpResolve } from '../../../shared/contracts/scan-help.ts';
import { ScanApiError } from '../api/errors.ts';

export type StepUpBody = NonNullable<ScanHelpResolve['stepUp']>;

/** What the PIN tray is told: the level the decision needs and the level held. */
export interface StepUpAsk {
  required: string;
  have: string;
}

/**
 * Runs a decision; on 403 APPROVAL_LEVEL with `stepUp` it asks the person for the PIN (or badge)
 * and sends the same decision once more with it. No tray, a dismissed tray, or `stepUp: false`
 * (a PIN-only responder) leaves the refusal as it was. The retry's own refusal is final.
 */
export async function withStepUp<T>(
  run: (stepUp?: StepUpBody) => Promise<T>,
  ask: ((need: StepUpAsk) => Promise<StepUpBody | null>) | undefined,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const need = error instanceof ScanApiError ? error.approval : undefined;
    if (error instanceof ScanApiError && error.code === 'APPROVAL_LEVEL' && need?.stepUp && ask) {
      const stepUp = await ask({ required: need.required, have: need.have });
      if (stepUp) return run(stepUp);
    }
    throw error;
  }
}
