import type { PresetComponent } from '../layer.tsx';
import { Desk } from './desk.tsx';
import { Split } from './split.tsx';

/** One line per preset: the key is the `preset` a screen asks for. */
export const PRESETS: Record<string, PresetComponent> = {
  split: Split,
  desk: Desk,
};
