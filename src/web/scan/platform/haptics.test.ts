import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureOutcome } from '../machine/fixture-data.test-support.ts';
import { buzz, canBuzz, HAPTIC_PATTERNS } from './haptics.ts';
import { useVerdictHaptic } from './use-verdict-haptic.ts';

describe('buzz', () => {
  it('pins the spec map: light tap, double tap, one heavy tap, none for system', () => {
    expect(HAPTIC_PATTERNS.ok).toEqual([20]);
    expect(HAPTIC_PATTERNS.heads_up).toEqual([30, 60, 30]);
    expect(HAPTIC_PATTERNS.refused).toEqual([120]);
    expect(HAPTIC_PATTERNS.system).toBeUndefined();
  });

  it('goes through the native bridge when there is one, and not the Vibration API', () => {
    const bridge = { postMessage: vi.fn() };
    const vibrate = vi.fn(() => true);
    expect(buzz('refused', bridge, { vibrate }, true)).toBe(true);
    expect(bridge.postMessage).toHaveBeenCalledTimes(1);
    expect(JSON.parse(bridge.postMessage.mock.calls[0]?.[0] as string)).toEqual({
      version: 1,
      op: 'haptic',
      pattern: [...(HAPTIC_PATTERNS.refused ?? [])],
    });
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('a shell that does not report haptics gets the Vibration API, not the op', () => {
    const bridge = { postMessage: vi.fn() };
    const vibrate = vi.fn(() => true);
    expect(buzz('ok', bridge, { vibrate }, false)).toBe(true);
    expect(bridge.postMessage).not.toHaveBeenCalled();
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('ignores a kind that is not its own', () => {
    expect(buzz('constructor', undefined, { vibrate: vi.fn() })).toBe(false);
    expect(buzz('toString', undefined, { vibrate: vi.fn() })).toBe(false);
  });

  it('falls back to the Vibration API on the web', () => {
    const vibrate = vi.fn(() => true);
    expect(buzz('ok', undefined, { vibrate })).toBe(true);
    expect(vibrate).toHaveBeenCalledWith([...(HAPTIC_PATTERNS.ok ?? [])]);
  });

  it('does nothing where neither exists (iOS Safari), or for a kind with no pattern', () => {
    expect(buzz('ok', undefined, {} as Navigator)).toBe(false);
    expect(buzz('ready', { postMessage: vi.fn() }, { vibrate: vi.fn() }, true)).toBe(false);
    expect(buzz('undo', undefined, { vibrate: vi.fn() })).toBe(false);
  });

  it('a system verdict does not buzz', () => {
    const vibrate = vi.fn(() => true);
    expect(buzz('system', undefined, { vibrate })).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('knows whether the device can buzz', () => {
    expect(canBuzz(undefined, {} as Navigator, false)).toBe(false);
    expect(canBuzz(undefined, { vibrate: vi.fn() }, false)).toBe(true);
    expect(canBuzz({ postMessage: vi.fn() }, {} as Navigator, true)).toBe(true);
    expect(canBuzz({ postMessage: vi.fn() }, {} as Navigator, false)).toBe(false);
  });
});

describe('useVerdictHaptic', () => {
  function spy() {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    return vibrate;
  }

  it('buzzes once per verdict, not per render', () => {
    const vibrate = spy();
    const ok = fixtureOutcome('ok');
    const { rerender } = renderHook(({ o }) => useVerdictHaptic(o), { initialProps: { o: ok } });
    rerender({ o: ok });
    rerender({ o: ok });
    expect(vibrate).toHaveBeenCalledTimes(1);
    rerender({ o: fixtureOutcome('refused', 'voided') });
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(vibrate).toHaveBeenLastCalledWith([...(HAPTIC_PATTERNS.refused ?? [])]);
  });

  it('buzzes for a read saved offline, though the device made it; a system verdict is silent', () => {
    const vibrate = spy();
    const { rerender } = renderHook(({ o }) => useVerdictHaptic(o), {
      initialProps: { o: null as ReturnType<typeof fixtureOutcome> | null },
    });
    rerender({ o: fixtureOutcome('system', 'network', { local: true }) });
    expect(vibrate).not.toHaveBeenCalled();
    rerender({ o: fixtureOutcome('queued', null, { local: true }) });
    expect(vibrate).toHaveBeenLastCalledWith([...(HAPTIC_PATTERNS.ok ?? [])]);
  });

  it('is silent with no verdict, a replay or a decision made on the device', () => {
    const vibrate = spy();
    const { rerender } = renderHook(({ o }) => useVerdictHaptic(o), {
      initialProps: { o: null as ReturnType<typeof fixtureOutcome> | null },
    });
    rerender({ o: fixtureOutcome('ok', null, { replay: true }) });
    rerender({ o: fixtureOutcome('refused', 'network', { local: true }) });
    expect(vibrate).not.toHaveBeenCalled();
  });
});
