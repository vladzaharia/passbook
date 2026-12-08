import type { CustomerDisplaySettings } from '../../../shared/contracts/scan-customer-display.ts';
import type { ScreenScenes } from '../../../shared/contracts/scan-settings-spec.ts';
import { customerDisplayDefaults } from '../../../shared/scan-screen-defaults.ts';
import { effectiveScenes } from '../../../shared/screen-scenes.ts';
import type { PresetId, VStyle } from './content.ts';
import type { ReaderEdge } from './idle.ts';

export interface CustomerLook {
  /** Undefined: the size's default (`auto`). */
  preset: PresetId | undefined;
  /** Undefined is V1, the plain look. */
  vstyle: VStyle | undefined;
  edge: ReaderEdge | undefined;
  /** Buddy on the screen: the setting, else the look's default (off on Queue and Compact). */
  buddy: boolean;
  /** Scenes as played: off with Buddy off. The kill switch is applied by the server. */
  scenes: ScreenScenes;
}

/** Queue (`line`) and Compact (`strip`) leave Buddy off unless the screen turns it on. */
const BUDDY_OFF_LOOKS: readonly string[] = ['line', 'strip'];

/**
 * What the device's `display.customer` settings say, read through the read schema, with
 * `customerDisplayDefaults` for every absent field. With no settings at all the screen keeps the
 * Validator it has always drawn and no verdict style.
 */
export function customerLook(settings: CustomerDisplaySettings | undefined): CustomerLook {
  if (!settings) {
    return { preset: 'validator', vstyle: undefined, edge: undefined, buddy: true, scenes: 'off' };
  }
  const defaults = customerDisplayDefaults();
  const preset = settings.preset ?? defaults.preset;
  const edge = settings.readerEdge ?? defaults.readerEdge;
  const style: VStyle = settings.verdict?.style ?? defaults.verdict.style;
  // V1 is the plain look: no style, so `auto` still follows the window's size (`MarqueeScreen`).
  const vstyle = style === 'v1' ? undefined : style;
  const buddy = settings.buddy ?? !BUDDY_OFF_LOOKS.includes(preset);
  return {
    buddy,
    scenes: effectiveScenes({
      level: settings.scenes ?? 'off',
      buddy,
      whiteLabel: false,
      killed: false,
    }),
    // A chosen style on `auto` is drawn on the Validator, the preset every style is built on.
    preset: preset === 'auto' ? (vstyle ? 'validator' : undefined) : preset,
    vstyle,
    edge: edge === 'auto' ? undefined : edge,
  };
}
