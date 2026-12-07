import { useEffect, useState } from 'react';
import type { PresetId } from './content.ts';

export type SizeClass = 'S' | 'L';

const PRESET_IDS: readonly PresetId[] = [
  'validator',
  'greeting',
  'line',
  'strip',
  'split',
  'desk',
  'receipt',
  'frame',
];
/** A screen this much wider than tall is a strip, whatever its size. */
const STRIP_RATIO = 2.4;
/** The short side below which a screen is small: a phone on a stand, a kiosk's second display. */
const SMALL_SIDE = 720;

export const sizeClassOf = (w: number, h: number): SizeClass =>
  Math.min(w, h) < SMALL_SIDE ? 'S' : 'L';

const BY_SIZE: Record<SizeClass, PresetId> = { S: 'validator', L: 'greeting' };

/** The preset for a display of this size, until the contract names one. */
export function defaultPreset(w: number, h: number): PresetId {
  // Strip is a wide, short preset: never for a portrait screen.
  if (w > h && h > 0 && w / h >= STRIP_RATIO) return 'strip';
  return BY_SIZE[sizeClassOf(w, h)];
}

/** `?preset=` picks a preset in dev and in the gallery only; a production build ignores it. */
export function presetOverride(search: string): PresetId | null {
  if (!(import.meta.env.DEV || import.meta.env.VITE_E2E === '1')) return null;
  const v = new URLSearchParams(search).get('preset');
  return PRESET_IDS.find((id) => id === v) ?? null;
}

const viewport = () =>
  typeof window === 'undefined' ? { w: 0, h: 0 } : { w: window.innerWidth, h: window.innerHeight };

/**
 * The preset to draw: the explicit one, else the dev override, else `validator`, the layout every live
 * screen has today. Pass `bySize` to take `defaultPreset` for this window instead; MQ10 turns that on
 * once the device settings carry the choice.
 */
export function usePreset(explicit?: PresetId, bySize = false): PresetId {
  const [size, setSize] = useState(viewport);
  useEffect(() => {
    if (!bySize) return;
    const on = () => setSize(viewport());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [bySize]);
  if (explicit) return explicit;
  const override = typeof window === 'undefined' ? null : presetOverride(window.location.search);
  if (override) return override;
  return bySize ? defaultPreset(size.w, size.h) : 'validator';
}
