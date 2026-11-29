import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { type KioskView, KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { audienceOf as monitorAudienceOf } from '../../../shared/scan-defaults.ts';
import type { ScanActor } from './actor.ts';

export type ScanAudience = 'staff' | 'public' | 'customer' | 'kiosk';

/** Who reads a response: a monitor follows its `monitorAudience`; every other device by its role. */
export function audienceOf(actor: Pick<ScanActor, 'scanner' | 'settings'>): ScanAudience {
  const role: string | undefined = actor.scanner?.deviceRole;
  if (role === 'kiosk' || role === 'customer') return role;
  if (role === 'monitor') return monitorAudienceOf(actor.settings);
  return 'staff';
}

/** The first name only, or nothing when the title is not a plain name. */
const firstName = (title: string): KioskView['greet'] => {
  const word = title.trim().split(/\s+/)[0] ?? '';
  const parsed = KioskViewSchema.shape.greet.safeParse(word || undefined);
  return parsed.success ? parsed.data : undefined;
};

/**
 * The strict kiosk projection of an outcome: exactly a `KioskView`. Held and refused both give
 * `see_desk`; no reason, no name, no staff copy, no subs. The tone and words derive client-side.
 */
export function projectForKiosk(
  outcome: Pick<ScanOutcome, 'kind' | 'checkIn' | 'card'>,
): KioskView {
  if (outcome.kind === 'ok') {
    const out = outcome.checkIn?.direction === 'out';
    const greet = outcome.card ? firstName(outcome.card.title) : undefined;
    return KioskViewSchema.parse({
      screen: out ? 'goodbye' : 'welcome',
      ...(greet ? { greet } : {}),
      card: { band: out ? 'out' : 'in' },
    });
  }
  if (outcome.kind === 'ready') return KioskViewSchema.parse({ screen: 'welcome' });
  return KioskViewSchema.parse({ screen: 'see_desk' });
}
