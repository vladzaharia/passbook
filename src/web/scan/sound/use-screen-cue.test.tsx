import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sound } from './player.ts';
import { useScreenCue } from './use-screen-cue.ts';

describe('useScreenCue', () => {
  let vibrate: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.restoreAllMocks();
    vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const play = () => vi.spyOn(sound, 'play').mockImplementation(() => undefined);

  it('plays ok as a screen when the station sound is on, and never vibrates', () => {
    const p = play();
    renderHook(() => useScreenCue('accepted', 1, true));
    expect(p).toHaveBeenCalledWith('ok', { screen: true });
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('is silent by default, whatever the device preference says', () => {
    const p = play();
    renderHook(() => useScreenCue('accepted', 1));
    expect(p).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('a refused scan on a Screen plays and buzzes nothing', () => {
    const p = play();
    renderHook(() => useScreenCue('rejected', 1, true));
    renderHook(() => useScreenCue('failed', 2, true));
    expect(p).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('stays quiet for ready and checking, and cues again for a new revision', () => {
    const p = play();
    const { rerender } = renderHook(({ st, r }) => useScreenCue(st, r, true), {
      initialProps: { st: 'ready', r: 0 },
    });
    rerender({ st: 'checking', r: 1 });
    expect(p).not.toHaveBeenCalled();
    rerender({ st: 'accepted', r: 2 });
    rerender({ st: 'accepted', r: 3 });
    expect(p).toHaveBeenCalledTimes(2);
  });
});
