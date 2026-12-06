import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import * as haptics from '../platform/haptics.ts';
import { sound } from '../sound/player.ts';
import { volume } from '../sound/volume.ts';
import { SoundSheet } from './sound-sheet.tsx';

vi.mock('../platform/haptics.ts', () => ({
  buzz: vi.fn(),
  canBuzz: vi.fn(() => true),
  setVibration: vi.fn(),
  vibrationOn: vi.fn(() => true),
}));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(haptics.canBuzz).mockReturnValue(true);
  vi.mocked(haptics.vibrationOn).mockReturnValue(true);
  vi.mocked(haptics.setVibration).mockClear();
  vi.mocked(haptics.buzz).mockClear();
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
  it('names the volume level for assistive tech', () => {
    render(<SoundSheet on onToggle={vi.fn()} onClose={vi.fn()} />);
    const slider = screen.getByRole('slider', { name: 'Volume' });
    fireEvent.change(slider, { target: { value: '60' } });
    expect(slider).toHaveAttribute('aria-valuetext', '60%');
  });
  it('mutes: the volume slider is disabled while sound is off', () => {
    render(<SoundSheet on={false} onToggle={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('slider', { name: 'Volume' })).toBeDisabled();
  });
  it('turns vibration off and on, buzzing when it comes on', () => {
    const { rerender } = render(<SoundSheet on onToggle={vi.fn()} onClose={vi.fn()} />);
    const vib = screen.getByRole('switch', { name: 'Vibration' });
    fireEvent.click(vib);
    expect(haptics.setVibration).toHaveBeenLastCalledWith(false);
    expect(haptics.buzz).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('switch', { name: 'Vibration' }));
    expect(haptics.setVibration).toHaveBeenLastCalledWith(true);
    expect(haptics.buzz).toHaveBeenCalledWith('ok');
    rerender(<SoundSheet on onToggle={vi.fn()} onClose={vi.fn()} />);
  });
  it('hides vibration where the device cannot buzz', () => {
    vi.mocked(haptics.canBuzz).mockReturnValue(false);
    render(<SoundSheet on onToggle={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByRole('switch', { name: 'Vibration' })).toBeNull();
  });
  it('closes from the close button', () => {
    const onClose = vi.fn();
    render(<SoundSheet on onToggle={vi.fn()} onClose={onClose} />);
    fireEvent.click(screen.getAllByRole('button', { name: /close/i })[0] as HTMLElement);
    expect(onClose).toHaveBeenCalled();
  });
});
