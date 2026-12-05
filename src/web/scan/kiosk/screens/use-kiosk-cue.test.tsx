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

  it('plays ok on a check-in and reward when one is ready, with sound on', () => {
    const play = vi.spyOn(sound, 'play');
    renderHook(() => useKioskCue(welcome()));
    expect(play).toHaveBeenCalledWith('ok');
    expect(tones).toBeGreaterThan(0);
    renderHook(() => useKioskCue(reward()));
    expect(play).toHaveBeenCalledWith('reward');
  });

  it('stays silent off a verdict screen', () => {
    const play = vi.spyOn(sound, 'play');
    renderHook(() => useKioskCue(attract()));
    expect(play).not.toHaveBeenCalled();
  });

  it('makes no tone with sound off', () => {
    sound.setEnabled(false);
    tones = 0;
    renderHook(() => useKioskCue(welcome()));
    expect(tones).toBe(0);
  });
});
