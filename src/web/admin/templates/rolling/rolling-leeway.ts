import { APPLE_ACCEPTED_PERIODS, APPLE_MIN_PERIOD_S } from '@/shared/rolling-code.ts';

/** The wallets the field shows; Samsung skips rolling (BL15a), so it has no row. */
export type RollingWallet = 'google' | 'apple';

export interface Cadence {
  /** How often the wallet shows a new code, in seconds. */
  periodS: number;
  /** Steps the door accepts: the current one and the ones before it. */
  acceptedSteps: number;
  /** How long one code keeps working after it is shown, in seconds. */
  worksUpToS: number;
}

/** The span the step timeline draws, in seconds. */
export const TIMELINE_S = 7200;

/** Google steps accepted behind the current one: at least two minutes of leeway (D10). */
export function leewaySteps(intervalS: number): number {
  return Math.max(1, Math.ceil(120 / intervalS));
}

/** Cadence and "works up to" per wallet (badge-login D10). */
export function cadenceFor(wallet: RollingWallet, intervalS: number): Cadence {
  if (wallet === 'apple') {
    const periodS = Math.max(intervalS, APPLE_MIN_PERIOD_S);
    return {
      periodS,
      acceptedSteps: APPLE_ACCEPTED_PERIODS,
      worksUpToS: periodS * APPLE_ACCEPTED_PERIODS,
    };
  }
  const acceptedSteps = leewaySteps(intervalS) + 1;
  return { periodS: intervalS, acceptedSteps, worksUpToS: acceptedSteps * intervalS };
}

/** "5 min", "90 min", "1 h": whole hours from 60 min, minutes otherwise. */
export function formatSpan(seconds: number): string {
  const min = Math.round(seconds / 60);
  return min >= 60 && min % 60 === 0 ? `${min / 60} h` : `${min} min`;
}
