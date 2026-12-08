import { useEffect, useRef, useState } from 'react';
import { createBrightness } from '../../platform/brightness.ts';
import { createScreenDim } from '../../platform/screen-dim.ts';
import { useThermalState } from '../../platform/thermal-state.ts';
import type { KioskState } from '../types.ts';
import { brightnessDwellMs, kioskBrightnessTarget } from './kiosk-brightness-state.ts';

/** The kiosk page connects no native shell, so the platform's overlay does the dimming. */
const NO_SHELL = {
  has: () => false,
  brightness: () => Promise.resolve({ ok: false as const, code: 'UNSUPPORTED' as const }),
};

/**
 * Drives the Lobby's backlight from its state (G15) through `createBrightness`, which hands the level
 * back on unmount and pagehide. Any touch or key lifts the dim and restarts the dwell.
 */
export function useKioskBrightness(state: KioskState): void {
  const dwellActive = state.screen.s === 'home' && !state.halt;
  const dwellMs = brightnessDwellMs(state);
  const [dwelled, setDwelled] = useState(false);
  const [touches, setTouches] = useState(0);
  useEffect(() => {
    const touch = () => setTouches((n) => n + 1);
    const opts = { capture: true, passive: true } as const;
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    for (const e of events) document.addEventListener(e, touch, opts);
    return () => {
      for (const e of events) document.removeEventListener(e, touch, opts);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `touches` restarts the dwell
  useEffect(() => {
    setDwelled(false);
    if (!dwellActive) return;
    const handle = setTimeout(() => setDwelled(true), dwellMs);
    return () => clearTimeout(handle);
  }, [dwellActive, dwellMs, touches]);
  const thermalState = useThermalState();
  const target = kioskBrightnessTarget(state, dwelled, { thermalState });
  const level = target?.level;
  const rampMs = target?.rampMs;
  const live = useRef<ReturnType<typeof createBrightness> | null>(null);
  useEffect(() => {
    const brightness = createBrightness(NO_SHELL, {
      deviceType: 'kiosk',
      dim: createScreenDim(
        document,
        () =>
          typeof matchMedia === 'function' &&
          matchMedia('(prefers-reduced-motion: reduce)').matches,
      ),
    });
    live.current = brightness;
    return () => {
      live.current = null;
      brightness.dispose();
    };
  }, []);
  useEffect(() => {
    if (level === undefined || rampMs === undefined) return;
    live.current?.set({ level, rampMs });
  }, [level, rampMs]);
}
