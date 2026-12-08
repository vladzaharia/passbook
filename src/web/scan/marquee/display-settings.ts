import type { CustomerDisplaySettings } from '../../../shared/contracts/scan-customer-display.ts';
import type { ScreenScenes } from '../../../shared/contracts/scan-settings-spec.ts';
import { customerDisplayDefaults } from '../../../shared/scan-screen-defaults.ts';
import { effectiveScenes } from '../../../shared/screen-scenes.ts';
import { usableVerdictWord } from '../../../shared/verdict-words.ts';
import type { PresetId, VStyle } from './content.ts';
import type { ReaderEdge } from './idle.ts';

export const WORD_SLOTS = ['in', 'out', 'hold', 'desk'] as const;
export type SlotWords = Partial<Record<(typeof WORD_SLOTS)[number], string>>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The words a screen says: layers from least to most specific, each slot a string or `{ word }`.
 * A word that fails the lint is skipped, so the style's own word shows. The live screen and the
 * Console preview both resolve words here.
 */
export function effectiveWords(layers: readonly unknown[]): SlotWords {
  const out: SlotWords = {};
  for (const layer of layers) {
    if (!isRecord(layer)) continue;
    for (const slot of WORD_SLOTS) {
      const raw = layer[slot];
      const word = usableVerdictWord(
        typeof raw === 'string'
          ? raw
          : isRecord(raw)
            ? (raw.word as string | undefined)
            : undefined,
        slot,
        '',
      );
      if (word) out[slot] = word;
    }
  }
  return out;
}

export interface CustomerLook {
  /** What the device's own slots say; empty when none is set. */
  words: SlotWords;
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
export function customerLook(
  settings: CustomerDisplaySettings | undefined,
  /**
   * The session's `verdict.words` (bare strings); the device's own slots win over them.
   * Once M2 lands the server resolves Org, Session and Device into the display it sends the screen,
   * so session words arrive already resolved and callers need not pass this.
   */
  sessionWords?: unknown,
): CustomerLook {
  if (!settings) {
    return {
      preset: 'validator',
      vstyle: undefined,
      edge: undefined,
      buddy: true,
      scenes: 'off',
      words: effectiveWords([sessionWords]),
    };
  }
  const defaults = customerDisplayDefaults();
  const preset = settings.preset ?? defaults.preset;
  const edge = settings.readerEdge ?? defaults.readerEdge;
  const style: VStyle = settings.verdict?.style ?? defaults.verdict.style;
  // V1 is the plain look: no style, so `auto` still follows the window's size (`MarqueeScreen`).
  const vstyle = style === 'v1' ? undefined : style;
  const buddy = settings.buddy ?? !BUDDY_OFF_LOOKS.includes(preset);
  return {
    words: effectiveWords([sessionWords, settings.verdict?.slots]),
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

export interface SeatSources {
  buddy: boolean | undefined;
  whiteLabel: boolean;
  duo: 'outside';
}

/**
 * Where the Marquee Buddy's three inputs come from. `buddy` is the screen's resolved `buddy`
 * setting (`display.customer.buddy`; absent is the look's default). White-label follows the server:
 * no org is one yet (#1547). A Marquee only ever draws the Customer screen, the Duo's outside pane: the Operator
 * inside has no Buddy of its own to hide.
 */
export function seatSources(settings: CustomerDisplaySettings | undefined): SeatSources {
  const buddy = (settings as { buddy?: unknown } | undefined)?.buddy;
  return {
    buddy: typeof buddy === 'boolean' ? buddy : undefined,
    // No org is white-label until issue #1547 (the server's ORG_WHITE_LABEL is false); a logo is not one.
    whiteLabel: false,
    duo: 'outside',
  };
}
