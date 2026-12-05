import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_HOLD_MS, STAFF_SHEET_IDLE_MS, STAFF_SHEET_LABELS } from './idle.ts';
import { StaffHotspot } from './staff-hotspot.tsx';
import { StaffSheet } from './staff-sheet.tsx';

afterEach(cleanup);

const sheet = (paused: boolean, onPauseToggle = vi.fn()) =>
  render(
    <StaffSheet
      testId="sheet"
      title="Dana"
      backLabel="Back"
      doneLabel="Done"
      paused={paused}
      pauseTestId="pause"
      busy={false}
      device="Lobby 1 · Online · Web"
      items={[
        { id: 'a', testId: 'item-a', icon: null, label: 'A', onClick: vi.fn() },
        { id: 'b', testId: 'item-b', icon: null, label: 'B', value: 'On', onClick: vi.fn() },
      ]}
      onPauseToggle={onPauseToggle}
      onDone={vi.fn()}
    />,
  );

describe('staff sheet', () => {
  it('holds Pause in the first slot with the fixed labels', () => {
    sheet(false);
    const rows = [...document.querySelectorAll('.ssheet-row')];
    expect(rows[0]?.getAttribute('data-testid')).toBe('pause');
    expect(rows[0]?.textContent).toBe(STAFF_SHEET_LABELS.pause);
    cleanup();
    sheet(true);
    expect(document.querySelector('.ssheet-row')?.textContent).toBe(STAFF_SHEET_LABELS.resume);
  });

  it('lists the items after it, shows a value instead of the chevron, and the device line', () => {
    const toggle = vi.fn();
    sheet(false, toggle);
    expect(screen.getByTestId('item-b').textContent).toContain('On');
    expect(screen.getByTestId('kiosk-staff-device').textContent).toBe('Lobby 1 · Online · Web');
    fireEvent.click(screen.getByTestId('pause'));
    expect(toggle).toHaveBeenCalled();
  });

  it('closes after one shared idle limit', () => {
    expect(STAFF_SHEET_IDLE_MS).toBe(20_000);
  });
});

describe('staff hotspot', () => {
  it('opens only after the hold', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    render(<StaffHotspot onOpen={onOpen} />);
    fireEvent.pointerDown(screen.getByTestId('kiosk-staff-hotspot'));
    act(() => void vi.advanceTimersByTime(STAFF_HOLD_MS - 1));
    expect(onOpen).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));
    expect(onOpen).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
