import type { z } from 'zod';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { greetName } from './lookup.ts';
import type { KioskPassRow } from './repo-lookup.ts';

type View = z.infer<typeof KioskViewSchema>;

/**
 * What a kiosk is sent of a scan: the first name and the band, never the reason. Anything that is
 * not a plain success is the same "see the desk" screen, so a refusal teaches a guest nothing.
 */
export function kioskViewOf(outcome: ScanOutcome, pass: KioskPassRow | null, out: boolean): View {
  if (outcome.kind !== 'ok' || !pass)
    return { screen: 'see_desk', overridable: outcome.refusalOverridable === true };
  return {
    screen: out ? 'goodbye' : 'welcome',
    greet: greetName(pass),
    card: { band: out ? 'out' : 'in' },
    ...(outcome.milestone === 'reward' ? { reward: { ready: true as const } } : {}),
  };
}
