import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { powerCapped } from '../../../shared/screen-brightness.ts';
import {
  getPowerSnapshot,
  getThermalState,
  resetPower,
  setBattery,
  setThermalState,
  usePower,
} from './thermal-state.ts';

afterEach(() => resetPower());

describe('thermal state', () => {
  it('is nominal until a shell says otherwise, and absent means nominal', () => {
    expect(getThermalState()).toBe('nominal');
    setThermalState('slow');
    expect(getThermalState()).toBe('slow');
    setThermalState(undefined);
    expect(getThermalState()).toBe('nominal');
  });
});

describe('power reading', () => {
  it('holds the battery and heat, lets charging lift the cap, and resets', () => {
    setBattery({ pct: 12, charging: false });
    setThermalState('slow');
    expect(getPowerSnapshot()).toEqual({ pct: 12, charging: false, thermalState: 'slow' });
    expect(powerCapped(getPowerSnapshot())).toBe(true);
    setThermalState(undefined);
    expect(powerCapped(getPowerSnapshot())).toBe(true);
    setBattery({ pct: 12, charging: true });
    expect(powerCapped(getPowerSnapshot())).toBe(false);
    resetPower();
    expect(getPowerSnapshot()).toEqual({ thermalState: 'nominal' });
  });

  it('usePower follows the readings and an unchanged reading does not re-render', () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return usePower();
    });
    act(() => setBattery({ pct: 10, charging: false }));
    expect(result.current).toEqual({ pct: 10, charging: false, thermalState: 'nominal' });
    const n = renders;
    act(() => setBattery({ pct: 10, charging: false }));
    expect(renders).toBe(n);
    act(() => setBattery({ pct: 10, charging: true }));
    expect(powerCapped(result.current)).toBe(false);
    act(() => resetPower());
    expect(result.current).toEqual({ thermalState: 'nominal' });
  });
});
