import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BrightnessSettingsRead } from '../../../shared/contracts/screen-brightness.ts';
import {
  type BrightnessState,
  type BrightnessTarget,
  resolveBrightnessFor,
} from '../../../shared/screen-brightness.ts';
import { createBrightness } from '../platform/brightness.ts';
import { pageShell } from '../platform/page-shell.ts';
import { usePower } from '../platform/thermal-state.ts';
import { type IdleClock, realClock } from './clock.ts';

/** A role page has no native frame of its own to dim: it never offers the shell. */
const NO_SHELL = {
  has: () => false,
  brightness: () => Promise.resolve({ ok: false as const, code: 'UNSUPPORTED' as const }),
};

/** Sleep windows are minute-sharp; an attract screen looks again this often. */
const SLEEP_LOOK_MS = 30_000;

/**
 * Feeds the screen's state to the G15 resolver and hands the target to the page's one brightness
 * (native op, else the overlay). It is called once per screen mount and disposed on unmount. The target
 * is applied in a layout effect, so a verdict's 1.0 leaves in the tick of the paint and nothing awaits
 * the reply. Returns the resolved target: `state` is `sleep` while a sleep window holds an idle screen.
 * `null` for a device type that does not own its backlight.
 */
export function useBrightness({
  state,
  deviceType,
  settings,
  zone,
  overlayOnly = false,
  clock = realClock,
  now = Date.now,
}: {
  state: BrightnessState;
  deviceType: unknown;
  settings: BrightnessSettingsRead | undefined;
  zone: string;
  /** A role page: always the overlay, whatever the main frame lists. */
  overlayOnly?: boolean;
  clock?: IdleClock;
  now?: () => number;
}): BrightnessTarget | null {
  const power = usePower();
  const [, look] = useState(0);
  const watching = state === 'idle' && (settings?.sleep?.length ?? 0) > 0;
  useEffect(() => {
    if (!watching) return;
    let handle: unknown;
    const arm = () => {
      handle = clock.setTimeout(() => {
        look((n) => n + 1);
        arm();
      }, SLEEP_LOOK_MS);
    };
    arm();
    return () => clock.clearTimeout(handle);
  }, [watching, clock]);

  const target = resolveBrightnessFor(deviceType, { state, now: now(), zone }, settings, power);

  const brightness = useRef<ReturnType<typeof createBrightness> | null>(null);
  const type = useRef(deviceType);
  const held = useRef<{ level: number | null; rampMs: number } | null>(null);
  useLayoutEffect(() => {
    const made = createBrightness(overlayOnly ? NO_SHELL : pageShell, { deviceType: type.current });
    brightness.current = made;
    if (held.current) made.set(held.current);
    return () => {
      made.dispose();
      brightness.current = null;
    };
  }, [overlayOnly]);
  useLayoutEffect(() => {
    type.current = deviceType;
    brightness.current?.setDeviceType(deviceType);
  }, [deviceType]);
  const level = target?.level;
  const rampMs = target?.rampMs;
  useLayoutEffect(() => {
    if (level === undefined || rampMs === undefined) return;
    held.current = { level, rampMs };
    brightness.current?.set(held.current);
  }, [level, rampMs]);
  return target;
}
