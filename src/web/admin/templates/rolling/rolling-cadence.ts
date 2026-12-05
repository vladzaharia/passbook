import {
  APPLE_ACCEPTED_PERIODS,
  acceptedSteps,
  periodFor,
  type RollingChannel,
  type RollingInterval,
  rollingWorksUpToS,
  stepStartMs,
} from '@/shared/rolling-code.ts';

/** The wallets the field shows; Samsung skips rolling (BL15a), so it has no row. */
export type RollingWallet = 'google' | 'apple';

const CHANNEL: Record<RollingWallet, RollingChannel> = { google: 'G', apple: 'A' };

export interface Cadence {
  /** How often the wallet shows a new code, in seconds. */
  periodS: number;
  /** Steps before the current one that the door still accepts. */
  pastSteps: number;
  /** Steps after the current one that the door accepts, for a phone clock running ahead. */
  futureSteps: number;
  /** How long one code keeps working after it is shown, in seconds. */
  worksUpToS: number;
}

/** A fixed step, so the window comes from the server's own `acceptedSteps` without a clock. */
const REF_STEP = 1000;

/** Cadence per wallet from the shared rolling-code helpers the door verifies with. */
export function cadenceFor(wallet: RollingWallet, interval: RollingInterval): Cadence {
  const channel = CHANNEL[wallet];
  const periodS = periodFor(channel, interval);
  const steps = acceptedSteps(channel, interval, stepStartMs(REF_STEP, periodS));
  const pastSteps = REF_STEP - Math.min(...steps);
  return {
    periodS,
    pastSteps,
    futureSteps: Math.max(...steps) - REF_STEP,
    worksUpToS:
      wallet === 'google' ? rollingWorksUpToS(interval) : periodS * APPLE_ACCEPTED_PERIODS,
  };
}

/** "5 min", "90 min", "1 h": whole hours from 60 min, minutes otherwise. */
export function formatInterval(seconds: number): string {
  const min = Math.round(seconds / 60);
  return min >= 60 && min % 60 === 0 ? `${min / 60} h` : `${min} min`;
}
