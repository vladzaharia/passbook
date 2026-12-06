import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_SHEET_COPY } from '../../../shared/copy/staff-sheet.ts';
import { STAFF_HOLD_MS, STAFF_SHEET_IDLE_MS } from './idle.ts';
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
    expect(rows[0]?.textContent).toBe(STAFF_SHEET_COPY.pause);
    cleanup();
    sheet(true);
    expect(document.querySelector('.ssheet-row')?.textContent).toBe(STAFF_SHEET_COPY.resume);
  });

  it('lists the items after it, shows a value instead of the chevron, and the device line', () => {
    const toggle = vi.fn();
    sheet(false, toggle);
    expect(screen.getByTestId('item-b').textContent).toContain('On');
    expect(screen.getByTestId('ssheet-device').textContent).toBe('Lobby 1 · Online · Web');
    fireEvent.click(screen.getByTestId('pause'));
    expect(toggle).toHaveBeenCalled();
  });

  it('closes itself after the idle limit with no touch, and a touch restarts the wait', () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(
      <StaffSheet
        testId="sheet"
        title="Dana"
        backLabel="Back"
        doneLabel="Done"
        paused={false}
        pauseTestId="pause"
        busy={false}
        items={[]}
        onPauseToggle={vi.fn()}
        onDone={onDone}
      />,
    );
    act(() => void vi.advanceTimersByTime(STAFF_SHEET_IDLE_MS - 5000));
    fireEvent.pointerDown(document.body);
    act(() => void vi.advanceTimersByTime(STAFF_SHEET_IDLE_MS - 1));
    expect(onDone).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));
    expect(onDone).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('uses neutral test ids unless the host passes its own', () => {
    sheet(false);
    expect(screen.getByTestId('ssheet-back')).toBeTruthy();
    expect(screen.getByTestId('ssheet-done')).toBeTruthy();
  });
});

describe('staff hotspot', () => {
  it('opens only after the hold', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    render(<StaffHotspot onOpen={onOpen} />);
    fireEvent.pointerDown(screen.getByTestId('ssheet-hotspot'));
    act(() => void vi.advanceTimersByTime(STAFF_HOLD_MS - 1));
    expect(onOpen).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));
    expect(onOpen).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
