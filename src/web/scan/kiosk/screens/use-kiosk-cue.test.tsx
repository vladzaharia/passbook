import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sound } from '../../sound/player.ts';
import { KIOSK_CASES } from '../../visual-kiosk.tsx';
import type { KioskState } from '../types.ts';
import { useKioskCue } from './use-kiosk-cue.ts';

const make = (name: string) => () => KIOSK_CASES[name]?.() as KioskState;
const [welcome, reward, attract] = [make('welcome'), make('reward'), make('attract')];

let tones = 0;
const param = () => ({
  value: 0,
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  exponentialRampToValueAtTime() {},
  cancelScheduledValues() {},
});
class FakeContext {
  currentTime = 1;
  state = 'running';
  destination = {};
  baseLatency = 0.01;
  outputLatency = 0.01;
  resume = vi.fn(async () => {});
  createOscillator() {
    tones++;
    return { connect: (n: unknown) => n, start() {}, stop() {}, frequency: param(), type: '' };
  }
  createBiquadFilter() {
    return { type: '', frequency: { value: 0 }, connect: (n: unknown) => n };
  }
  createGain() {
    return { gain: param(), connect: (n: unknown) => n, disconnect() {} };
  }
}

describe('Lobby verdict cue', () => {
  beforeEach(() => {
    tones = 0;
    vi.stubGlobal('AudioContext', FakeContext);
    sound.setEnabled(true);
    sound.unlock();
    tones = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const on = (state: KioskState): KioskState => ({
    ...state,
    config: { ...state.config, sound: true } as unknown as KioskState['config'],
  });

  it('station off: silent whatever the device flag says', () => {
    const play = vi.spyOn(sound, 'play');
    renderHook(() => useKioskCue(welcome()));
    expect(tones).toBe(0);
    expect(play).not.toHaveBeenCalled();
  });

  it('station on and device on: plays ok on a check-in, and on a reward too', () => {
    renderHook(() => useKioskCue(on(welcome())));
    expect(tones).toBeGreaterThan(0);
    tones = 0;
    renderHook(() => useKioskCue(on(reward())));
    expect(tones).toBeGreaterThan(0);
  });

  it('station on and device muted: silent', () => {
    sound.setEnabled(false);
    tones = 0;
    renderHook(() => useKioskCue(on(welcome())));
    expect(tones).toBe(0);
  });

  it('stays silent off a verdict screen', () => {
    renderHook(() => useKioskCue(on(attract())));
    expect(tones).toBe(0);
  });

  it('a re-render with the same view plays no second cue', () => {
    const state = on(welcome());
    const { rerender } = renderHook(({ s }) => useKioskCue(s), { initialProps: { s: state } });
    const first = tones;
    expect(first).toBeGreaterThan(0);
    rerender({ s: { ...state } });
    expect(tones).toBe(first);
  });
});
