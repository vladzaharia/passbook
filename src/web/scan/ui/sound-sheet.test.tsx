import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { sound } from '../sound/player.ts';
import { volume } from '../sound/volume.ts';
import { SoundSheet } from './sound-sheet.tsx';

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('the Sound sheet', () => {
  it('toggles sound and plays each cue', () => {
    const play = vi.spyOn(sound, 'play').mockImplementation(() => undefined);
    const onToggle = vi.fn();
    render(<SoundSheet on onToggle={onToggle} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Sound' }));
    expect(onToggle).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Play Not valid' }));
    expect(play).toHaveBeenCalledWith('refused', {});
    fireEvent.click(screen.getByRole('button', { name: 'Play LiveCode verified' }));
    expect(play).toHaveBeenLastCalledWith('reward', { garnish: 'click' });
  });
  it('saves the volume', () => {
    render(<SoundSheet on onToggle={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole('slider', { name: 'Volume' }), { target: { value: '30' } });
    expect(volume()).toBeCloseTo(0.3);
    expect(localStorage.getItem('passbook-scan-volume')).toBe('0.3');
  });
  it('disables the cues while sound is off', () => {
    render(<SoundSheet on={false} onToggle={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Play Checked in' })).toBeDisabled();
  });
});
