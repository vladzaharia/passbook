import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_SHEET_COPY } from '../../../shared/copy/staff-sheet.ts';
import { STAFF_SHEET_IDLE_MS } from '../staff-sheet/idle.ts';
import { deviceLine, StaffMenu } from './staff-menu.tsx';

afterEach(cleanup);

const menu = (over: Partial<Parameters<typeof StaffMenu>[0]> = {}) => {
  const props = {
    device: 'Door 1 · Online · Web',
    paused: false,
    soundAvailable: true,
    soundOn: false,
    onPauseToggle: vi.fn(),
    onSoundToggle: vi.fn(),
    onReload: vi.fn(),
    onDone: vi.fn(),
    ...over,
  };
  render(<StaffMenu {...props} />);
  return props;
};

describe('Marquee staff menu', () => {
  it('offers Pause first, then Sound, then Reload', () => {
    menu();
    const ids = [...document.querySelectorAll('.ssheet-row')].map((r) =>
      r.getAttribute('data-testid'),
    );
    expect(ids).toEqual(['mq-staff-pause', 'mq-staff-sound', 'mq-staff-reload']);
  });
  it('toggles Pause and says Resume while paused', () => {
    const p = menu();
    fireEvent.click(screen.getByTestId('mq-staff-pause'));
    expect(p.onPauseToggle).toHaveBeenCalledTimes(1);
    cleanup();
    menu({ paused: true });
    expect(screen.getByTestId('mq-staff-pause').textContent).toBe(STAFF_SHEET_COPY.resume);
  });
  it('asks for Sound and shows its state', () => {
    const p = menu();
    const before = screen.getByTestId('mq-staff-sound').textContent;
    fireEvent.click(screen.getByTestId('mq-staff-sound'));
    expect(p.onSoundToggle).toHaveBeenCalledTimes(1);
    cleanup();
    menu({ soundOn: true });
    expect(screen.getByTestId('mq-staff-sound').textContent).not.toBe(before);
  });
  it('shows the refusal line', () => {
    menu({ error: 'Scan your badge again.' });
    expect(screen.getByText('Scan your badge again.')).toBeTruthy();
  });
  it('hides Sound when the scanner has none, and Reload calls through', () => {
    const p = menu({ soundAvailable: false });
    expect(screen.queryByTestId('mq-staff-sound')).toBeNull();
    fireEvent.click(screen.getByTestId('mq-staff-reload'));
    expect(p.onReload).toHaveBeenCalled();
  });
  it('closes after 20 s idle', () => {
    vi.useFakeTimers();
    const p = menu();
    act(() => {
      vi.advanceTimersByTime(STAFF_SHEET_IDLE_MS + 1);
    });
    expect(p.onDone).toHaveBeenCalled();
    vi.useRealTimers();
  });
  it('builds the device line from name, link and version', () => {
    expect(deviceLine('Door 1', true, 'Mozilla/5.0')).toMatch(/^Door 1 · .+ · .+$/);
    expect(deviceLine(undefined, false, 'Mozilla/5.0').startsWith('Door 1')).toBe(false);
  });
});
