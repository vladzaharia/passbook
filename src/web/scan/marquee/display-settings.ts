import type { CustomerDisplaySettings } from '../../../shared/contracts/scan-customer-display.ts';
import { customerDisplayDefaults } from '../../../shared/scan-screen-defaults.ts';
import type { PresetId, VStyle } from './content.ts';
import type { ReaderEdge } from './idle.ts';

export interface CustomerLook {
  /** Undefined: the size's default (`auto`). */
  preset: PresetId | undefined;
  /** Undefined is V1, the plain look. */
  vstyle: VStyle | undefined;
  edge: ReaderEdge | undefined;
}

/**
 * What the device's `display.customer` settings say, read through the read schema, with
 * `customerDisplayDefaults` for every absent field. With no settings at all the screen keeps the
 * Validator it has always drawn and no verdict style.
 */
export function customerLook(settings: CustomerDisplaySettings | undefined): CustomerLook {
  if (!settings) {
    return { preset: 'validator', vstyle: undefined, edge: undefined };
  }
  const defaults = customerDisplayDefaults();
  const preset = settings.preset ?? defaults.preset;
  const edge = settings.readerEdge ?? defaults.readerEdge;
  const style: VStyle = settings.verdict?.style ?? defaults.verdict.style;
  // V1 is the plain look: no style, so `auto` still follows the window's size (`MarqueeScreen`).
  const vstyle = style === 'v1' ? undefined : style;
  return {
    // A chosen style on `auto` is drawn on the Validator, the preset every style is built on.
    preset: preset === 'auto' ? (vstyle ? 'validator' : undefined) : preset,
    vstyle,
    edge: edge === 'auto' ? undefined : edge,
  };
}

export interface SeatSources {
  buddy: boolean | undefined;
  whiteLabel: boolean;
  duo: 'outside';
}

/**
 * Where the Marquee Buddy's three inputs come from. `buddy` is the screen's resolved `buddy`
 * setting (`display.customer.buddy`; absent is the look's default). White-label is an org that
 * brings its own logo (`branding.logo`): Buddy is PassBook's, so it stays off a screen wearing the
 * org's mark. A Marquee only ever draws the Customer screen, the Duo's outside pane: the Operator
 * inside has no Buddy of its own to hide.
 */
export function seatSources(
  settings: CustomerDisplaySettings | undefined,
  logoUrl: string | null,
): SeatSources {
  const buddy = (settings as { buddy?: unknown } | undefined)?.buddy;
  return {
    buddy: typeof buddy === 'boolean' ? buddy : undefined,
    whiteLabel: logoUrl !== null,
    duo: 'outside',
  };
}
