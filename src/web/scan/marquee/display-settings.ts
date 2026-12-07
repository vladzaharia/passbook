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
  /** The modules the screen shows, resolved with the shared defaults (drawn once MQ10b feeds them). */
  modules: NonNullable<CustomerDisplaySettings['modules']>;
}

/**
 * What the device's `display.customer` settings say, read through the read schema, with
 * `customerDisplayDefaults` for every absent field. With no settings at all the screen keeps the
 * Validator it has always drawn and no verdict style.
 */
export function customerLook(settings: CustomerDisplaySettings | undefined): CustomerLook {
  if (!settings) {
    return { preset: 'validator', vstyle: undefined, edge: undefined, modules: [] };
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
    modules: settings.modules ?? defaults.modules,
  };
}
