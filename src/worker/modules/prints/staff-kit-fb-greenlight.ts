import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';

/** Greenlight is the staff word for an approval; the shared copy has not taken it yet. */
export const GREENLIGHT = {
  needs: 'Needs a Greenlight',
  get: 'Get a Greenlight',
  waiting: 'Waiting for a Greenlight',
  from: 'Greenlight from {staff}',
  ask: 'Ask remotely',
  pin: 'Enter PIN',
  pinTitle: 'PIN',
  canLetIn: 'A Greenlight can let in',
} as const;

/** Source words, exactly as the constants hold them, and the staff wording printed instead. */
const SWAPS: readonly (readonly [string, string])[] = [
  ['Needs a manager or desk lead', GREENLIGHT.needs],
  [SCAN_REASON_COPY.needs_approval.headline, GREENLIGHT.needs],
  ['Needs a manager', GREENLIGHT.needs],
  ['A manager can let in', GREENLIGHT.canLetIn],
  ['needs a manager.', 'needs a Greenlight.'],
  ['needs approval.', 'needs a Greenlight.'],
  ['Ask a manager or Manager PIN.', `${GREENLIGHT.get}: ${GREENLIGHT.ask} or ${GREENLIGHT.pin}.`],
  ['Tap Ask a manager', `Tap ${GREENLIGHT.ask}`],
  ['Tap Manager PIN', `Tap ${GREENLIGHT.pin}`],
  [SCAN_TRAY_COPY.pin.approvedBy.replace(' {staff}', ''), GREENLIGHT.from.replace(' {staff}', '')],
];

/** Staff-facing text with the approval flow named Greenlight. Text without those words is returned as is. */
export function greenlit(text: string): string {
  let t = text;
  for (const [from, to] of SWAPS) t = t.split(from).join(to);
  return t;
}
