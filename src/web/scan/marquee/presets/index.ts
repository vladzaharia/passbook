import type { PresetId } from '../content.ts';
import { greeting } from './greeting.tsx';
import { line } from './line.tsx';
import { strip } from './strip.tsx';
import type { PresetDef } from './types.ts';

/** The presets that replace P1's body. `validator` is the layer's own default and has no entry. */
export const PRESETS: Partial<Record<PresetId, PresetDef>> = { greeting, line, strip };
