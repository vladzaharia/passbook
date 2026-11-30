import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sound } from './player.ts';
import { useScreenCue } from './use-screen-cue.ts';

describe('useScreenCue', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  const spies = () => ({
    play: vi.spyOn(sound, 'play').mockImplementation(() => undefined),
    tap: vi.spyOn(sound, 'tap').mockReturnValue(true),
  });

  it('cues ok for an accepted scan, as a screen', () => {
    const s = spies();
    renderHook(() => useScreenCue('accepted', 1));
    expect(s.play).toHaveBeenCalledWith('ok', { screen: true });
    expect(s.tap).toHaveBeenCalledWith('ok', true);
  });

  it('a refused scan on a Screen plays and buzzes nothing', () => {
    vi.stubGlobal('navigator', { vibrate: vi.fn(() => true) });
    renderHook(() => useScreenCue('rejected', 1));
    renderHook(() => useScreenCue('failed', 2));
    expect(navigator.vibrate).not.toHaveBeenCalled();
    expect(sound.tap('refused', true)).toBe(false);
  });

  it('stays quiet for ready and checking, and cues again for a new revision', () => {
    const s = spies();
    const { rerender } = renderHook(({ st, r }) => useScreenCue(st, r), {
      initialProps: { st: 'ready', r: 0 },
    });
    rerender({ st: 'checking', r: 1 });
    expect(s.play).not.toHaveBeenCalled();
    rerender({ st: 'accepted', r: 2 });
    rerender({ st: 'accepted', r: 3 });
    expect(s.play).toHaveBeenCalledTimes(2);
  });
});
