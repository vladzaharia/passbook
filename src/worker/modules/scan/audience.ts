import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { type KioskView, KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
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

/** Held and refused look the same to a kiosk: one tone, so the tone never hints at the reason. */
export type KioskTone = 'ok' | 'hold' | 'neutral';

export interface KioskProjection {
  tone: KioskTone;
  /** Generic, never a reason's words. Null when the screen shows none. */
  headline: string | null;
  /** The screen offers `KIOSK_COPY.home.help`. */
  help: boolean;
  /** The screen offers `KIOSK_COPY.handoff.done`. */
  done: boolean;
  view: KioskView;
}

/** The first name only, or nothing when the title is not a plain name. */
const firstName = (title: string): KioskView['greet'] => {
  const word = title.trim().split(/\s+/)[0] ?? '';
  const parsed = KioskViewSchema.shape.greet.safeParse(word || undefined);
  return parsed.success ? parsed.data : undefined;
};

/** The strict kiosk projection of an outcome: no reason, no name on held or refused, no staff copy, no subs. */
export function projectForKiosk(
  outcome: Pick<ScanOutcome, 'kind' | 'checkIn' | 'card'>,
): KioskProjection {
  if (outcome.kind === 'ok') {
    const out = outcome.checkIn?.direction === 'out';
    const greet = outcome.card ? firstName(outcome.card.title) : undefined;
    return {
      tone: 'ok',
      headline: out ? KIOSK_COPY.pass.out : KIOSK_COPY.pass.in,
      help: false,
      done: true,
      view: KioskViewSchema.parse({
        screen: out ? 'goodbye' : 'welcome',
        ...(greet ? { greet } : {}),
        card: { band: out ? 'out' : 'in' },
      }),
    };
  }
  if (outcome.kind === 'ready') {
    return {
      tone: 'neutral',
      headline: null,
      help: false,
      done: false,
      view: KioskViewSchema.parse({ screen: 'welcome' }),
    };
  }
  return {
    tone: 'hold',
    headline: KIOSK_COPY.failure.seeDesk,
    help: true,
    done: true,
    view: KioskViewSchema.parse({ screen: 'see_desk' }),
  };
}
