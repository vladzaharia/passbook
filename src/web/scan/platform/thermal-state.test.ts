import { afterEach, describe, expect, it } from 'vitest';
import { getThermalState, setThermalState } from './thermal-state.ts';

afterEach(() => setThermalState(undefined));

describe('thermal state', () => {
  it('is nominal until a shell says otherwise, and absent means nominal', () => {
    expect(getThermalState()).toBe('nominal');
    setThermalState('slow');
    expect(getThermalState()).toBe('slow');
    setThermalState(undefined);
    expect(getThermalState()).toBe('nominal');
  });
});
