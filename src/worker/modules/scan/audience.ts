import type { z } from 'zod';
import { HAS_HIDDEN } from '../../../passkit/template/scan-display/format.ts';
import { plausibleName } from '../../../passkit/template/scan-display/render-header.ts';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { type KioskView, KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import type { DeviceRoleSchema } from '../../../shared/contracts/scanners.ts';
import { audienceOf as monitorAudienceOf } from '../../../shared/scan-defaults.ts';
import type { ScanActor } from './actor.ts';

type DeviceRole = z.infer<typeof DeviceRoleSchema>;

export type ScanAudience = 'staff' | 'public' | 'customer' | 'kiosk';

/** Who reads a response: a monitor follows its `monitorAudience`; every other device by its role. Unknown roles get the most restrictive view. */
export function audienceOf(actor: Pick<ScanActor, 'scanner' | 'settings'>): ScanAudience {
  if (!actor.scanner) return 'staff';
  const role: DeviceRole = actor.scanner.deviceRole;
  switch (role) {
    case 'scan':
      return 'staff';
    case 'customer':
      return 'customer';
    case 'monitor':
      return monitorAudienceOf(actor.settings);
    case 'kiosk':
      return 'kiosk';
    default: {
      role satisfies never;
      return 'kiosk';
    }
  }
}

/** The first name only, or nothing when the title is not a plausible name (the Customer screen's rule). */
const firstName = (title: string): KioskView['greet'] => {
  const word = title.trim().split(/\s+/)[0] ?? '';
  if (!plausibleName(word, 1) || HAS_HIDDEN.test(title)) return undefined;
  const parsed = KioskViewSchema.shape.greet.safeParse(word);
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
