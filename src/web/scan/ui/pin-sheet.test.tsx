import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectSecretAbsent } from '../../../../test/helpers/secret-absent.ts';
import '../../lib/test-utils.tsx';
import { dismissStepUp, pendingStepUp } from '../../lib/step-up.ts';
import { stepUpExit } from '../../lib/step-up-exit.ts';
import type { RawRead } from '../input/types.ts';
import { createWedgeSource, WedgeFields } from '../input/wedge-source.ts';
import { fakeClock } from '../machine/store.test-support.ts';
import { shortName } from '../result/approval-parts.tsx';
import { type PinSheetApprovers, type StaffPinSheetProps, waitLine } from './pin-pad.tsx';
import { KioskPinSheet, PinSheet } from './pin-sheet.tsx';

const maya = { id: 'm1', name: 'Maya Ruiz', role: 'manager' };
const noor = { id: 'm2', name: 'Noor Khan', role: 'manager' };

function setup(over: Partial<StaffPinSheetProps> = {}) {
  const props: StaffPinSheetProps = {
    action: 'Redeem 1 Free coffee',
    managers: [maya],
    code: false,
    desk: false,
    busy: false,
    onApprove: vi.fn(),
    onCancel: vi.fn(),
    ...over,
  };
  const view = render(<PinSheet {...props} />);
  return {
    ...props,
    view,
    rerender: (next: Partial<StaffPinSheetProps>) =>
      view.rerender(<PinSheet {...props} {...next} />),
  };
}
const key = (d: string) => fireEvent.click(screen.getByRole('button', { name: d }));
const keys = (digits: string) => {
  for (const d of digits) key(d);
};

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

describe('Manager PIN sheet', () => {
  it('names the action and the manager', () => {
    setup();
    expect(screen.getByRole('dialog', { name: 'Manager PIN' })).toBeVisible();
    expect(screen.getByText('Approves: Redeem 1 Free coffee')).toBeVisible();
    expect(screen.getByText('Maya Ruiz')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });

  it('announces how many digits, never which', () => {
    setup();
    keys('482');
    expect(screen.getByRole('status')).toHaveTextContent('3 of 6 digits');
    expect(screen.getByRole('img', { name: 'PIN, 3 of 6 digits' })).toBeVisible();
    const live = document.body.textContent ?? '';
    expect(screen.getByRole('status').textContent).not.toMatch(/482/);
    expect(live).not.toContain('482 ');
  });

  it('sends the six digits once, as one string, and keeps none', () => {
    const { onApprove } = setup();
    keys('482913');
    expect(onApprove).toHaveBeenCalledExactlyOnceWith('m1', '482913');
    expect(screen.getByRole('status')).toHaveTextContent('Checking PIN');
    for (const k of screen.getAllByRole('button', { name: /^(\d|Delete)$/ }))
      expect(k).toHaveAttribute('aria-disabled', 'true');
    expect(document.querySelector('input')).toBeNull();
    expectSecretAbsent(document.body.innerHTML, '482913');
  });

  it('a reader typing a code into the tray is a scan: it never fills or sends the PIN', () => {
    const clock = fakeClock();
    const emitted: RawRead[] = [];
    const stop = createWedgeSource({ clock, fields: new WedgeFields() }).start((r) =>
      emitted.push(r),
    );
    const { onApprove } = setup();
    const target = screen.getByRole('button', { name: '1' });
    target.focus();
    const press = (key: string, code: string) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }),
      );
    for (const d of '48291305') {
      press(d, `Digit${d}`);
      clock.advance(10);
    }
    press('Enter', 'Enter');
    stop();
    expect(emitted).toEqual([{ method: 'wedge', code: '48291305' }]);
    expect(onApprove).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('');
    expect(screen.getByRole('img', { name: 'PIN, 0 of 6 digits' })).toBeVisible();
  });

  it('a typed digit on a physical keyboard is not taken either', () => {
    const { onApprove } = setup();
    const group = screen.getByRole('group', { name: 'Manager PIN' });
    for (const d of '1234567') fireEvent.keyDown(group, { key: d });
    expect(onApprove).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('delete takes the last digit back', () => {
    const { onApprove } = setup();
    keys('1234');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('status')).toHaveTextContent('3 of 6 digits');
    keys('789');
    expect(onApprove).toHaveBeenCalledWith('m1', '123789');
  });

  it('clears the digits when the app goes to the background', () => {
    const { onApprove } = setup();
    keys('1234');
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    hidden.mockRestore();
    expect(screen.getByRole('status')).toHaveTextContent('PIN cleared.');
    keys('12345');
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('clears the digits after a pause', () => {
    const { onApprove } = setup();
    keys('1234');
    act(() => {
      vi.advanceTimersByTime(30_001);
    });
    expect(screen.getByRole('status')).toHaveTextContent('PIN cleared.');
    keys('12345');
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('shows a refused PIN with the tries left and takes a fresh one', () => {
    const { onApprove, rerender } = setup();
    keys('111111');
    rerender({ note: { triesLeft: 2 } });
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong PIN. 2 tries left.');
    keys('222222');
    expect(onApprove).toHaveBeenLastCalledWith('m1', '222222');
    expect(onApprove).toHaveBeenCalledTimes(2);
  });

  it('shows the lockout and stops taking digits', () => {
    const { onApprove, rerender } = setup();
    rerender({ note: { locked: true, retryAfterMs: 240_000 } });
    expect(screen.getByRole('alert')).toHaveTextContent('Too many tries. Try again in 4 min.');
    for (const k of screen.getAllByRole('button', { name: /^\d$/ }))
      expect(k).toHaveAttribute('aria-disabled', 'true');
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('says so when the PIN got no answer, and takes a fresh one', () => {
    const { onApprove, rerender } = setup();
    keys('111111');
    rerender({ note: { unreachable: true } });
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't check the PIN. Try again.");
    keys('222222');
    expect(onApprove).toHaveBeenCalledTimes(2);
  });

  it('a lockout ends on its own: the keys come back when the wait is over', () => {
    const { onApprove, rerender } = setup();
    rerender({ note: { locked: true, retryAfterMs: 60_000 } });
    keys('111111');
    expect(onApprove).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(60_001);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('');
    keys('222222');
    expect(onApprove).toHaveBeenCalledExactlyOnceWith('m1', '222222');
  });

  it('a PIN nobody answered frees the keys again', () => {
    const { onApprove } = setup();
    keys('111111');
    expect(screen.getByRole('status')).toHaveTextContent('Checking PIN');
    act(() => {
      vi.advanceTimersByTime(8_000);
    });
    keys('222222');
    expect(onApprove).toHaveBeenCalledTimes(2);
  });

  it('names whose pass it is, since the card behind is only a band', () => {
    setup({ who: 'Anna Popescu · Coffee card' });
    expect(screen.getByText('Anna Popescu · Coffee card')).toBeVisible();
  });

  it('changing the manager drops the digits already keyed', () => {
    const { onApprove } = setup({
      managers: [
        { ...maya, id: 'x1' },
        { ...noor, id: 'x2' },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: /Maya Ruiz/ }));
    keys('123');
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: /Noor Khan/ }));
    expect(screen.getByRole('img', { name: 'PIN, 0 of 6 digits' })).toBeVisible();
    keys('456');
    expect(onApprove).not.toHaveBeenCalled();
    keys('789');
    expect(onApprove).toHaveBeenCalledExactlyOnceWith('x2', '456789');
  });

  it('asks who approves when several may, then remembers who for the next time', () => {
    const { onApprove, view } = setup({ managers: [maya, noor] });
    expect(screen.getByRole('button', { name: /Maya Ruiz/ })).toBeVisible();
    expect(screen.queryByRole('img', { name: /PIN/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Noor Khan/ }));
    expect(screen.getByRole('button', { name: 'Change' })).toBeVisible();
    keys('123456');
    expect(onApprove).toHaveBeenCalledWith('m2', '123456');
    view.unmount();
    setup({ managers: [maya, noor] });
    expect(screen.getByText('Noor Khan')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Maya Ruiz/ })).toBeNull();
  });

  it('with staff sign-in off the six digits alone find the manager', () => {
    const { onApprove } = setup({ managers: [], code: true });
    expect(screen.getByRole('dialog', { name: 'Manager code' })).toBeVisible();
    expect(screen.queryByText('Manager', { exact: true })).toBeNull();
    keys('123456');
    expect(onApprove).toHaveBeenCalledWith(undefined, '123456');
  });

  it('writes the PIN nowhere: no storage, no URL', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const url = location.href;
    setup();
    keys('482913');
    expect(set).not.toHaveBeenCalled();
    expect(location.href).toBe(url);
    set.mockRestore();
  });

  it('Cancel leaves; it waits while the PIN is with the server', () => {
    const { onCancel, rerender } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();
    rerender({ busy: true });
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});

describe('shortName', () => {
  it('is first name and last initial', () => {
    expect(shortName('Maya Ruiz')).toBe('Maya R.');
    expect(shortName('Ana María de la Cruz')).toBe('Ana C.');
    expect(shortName('Maya')).toBe('Maya');
  });
});

describe('modes', () => {
  it('Your PIN names the act on its line and keeps no manager row', () => {
    const { onApprove } = setup({
      mode: 'your-pin',
      line: 'Approve: Let in Dana R. · Door 1',
      managers: [maya, noor],
    });
    expect(screen.getByRole('dialog', { name: 'Your PIN' })).toBeVisible();
    expect(screen.getByText('Approve: Let in Dana R. · Door 1')).toBeVisible();
    expect(screen.queryByText('Maya Ruiz')).toBeNull();
    keys('123456');
    expect(onApprove).toHaveBeenCalledExactlyOnceWith(undefined, '123456');
  });

  it("Confirm it's you says what for", () => {
    setup({ mode: 'confirm', line: 'Pause Kiosk 1.' });
    expect(screen.getByRole('dialog', { name: "Confirm it's you" })).toBeVisible();
    expect(screen.getByText('Pause Kiosk 1.')).toBeVisible();
  });

  it('an admin gets the step-up sheet, never a keypad', async () => {
    setup({ principal: 'admin' });
    expect(await screen.findByRole('dialog', { name: "Confirm it's you" })).toBeVisible();
    expect(screen.queryByTestId('scan-keypad')).toBeNull();
  });

  it('an admin confirming goes on to onApprove and leaves for sign-in', async () => {
    const go = vi.spyOn(stepUpExit, 'go').mockImplementation(() => undefined);
    const { onApprove, onCancel } = setup({ principal: 'admin' });
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Polaris ID' }));
    expect(onApprove).toHaveBeenCalledExactlyOnceWith(undefined, '');
    expect(go).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
    go.mockRestore();
    dismissStepUp();
  });

  it('an admin dismissing the step-up calls onCancel', async () => {
    const { onApprove, onCancel } = setup({ principal: 'admin' });
    await screen.findByRole('dialog', { name: "Confirm it's you" });
    expect(pendingStepUp()).not.toBeNull();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onApprove).not.toHaveBeenCalled();
  });

  describe('a keyboard (from 640 up)', () => {
    afterEach(() => vi.unstubAllGlobals());
    const wide = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches }));

    it('types digits and Backspace', () => {
      wide(true);
      const { onApprove } = setup();
      fireEvent.keyDown(window, { key: '4' });
      fireEvent.keyDown(window, { key: '8' });
      expect(screen.getByRole('status')).toHaveTextContent('2 of 6 digits');
      fireEvent.keyDown(window, { key: 'Backspace' });
      expect(screen.getByRole('status')).toHaveTextContent('1 of 6 digits');
      for (const d of '23456') fireEvent.keyDown(window, { key: d });
      fireEvent.keyDown(window, { key: 'Enter' });
      expect(onApprove).toHaveBeenCalledExactlyOnceWith('m1', '423456');
    });

    it('reads nothing on a phone', () => {
      wide(false);
      setup();
      fireEvent.keyDown(window, { key: '4' });
      expect(screen.getByRole('status')).toHaveTextContent('');
    });
  });

  it('says so when there are no managers, with no keys to press', () => {
    setup({ managers: [] });
    expect(screen.getByRole('alert')).toHaveTextContent('No managers on this session.');
    expect(screen.queryByTestId('scan-keypad')).toBeNull();
  });

  it('Esc does nothing while the PIN is being checked', () => {
    const { onCancel } = setup({ busy: true });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('frees the keys when a check ends with no PIN note', () => {
    const { rerender } = setup();
    keys('123456');
    expect(screen.getByRole('status')).toHaveTextContent('Checking PIN');
    rerender({ busy: true });
    rerender({ busy: false });
    expect(screen.getByRole('status')).not.toHaveTextContent('Checking PIN');
  });

  it('a wrong PIN reads the same in every mode', () => {
    setup({ mode: 'your-pin', note: { triesLeft: 3 } });
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong PIN. 3 tries left.');
  });
});

describe('Approve as', () => {
  const rows = [
    { id: 's1', label: 'Sam', role: 'manager' },
    { id: 's2', label: 'Ana R.', role: 'desk' },
  ];
  const slot = (): PinSheetApprovers => ({
    rows,
    onPick: vi.fn(),
    onUsePin: vi.fn(),
    onCancel: vi.fn(),
  });

  it('shows the rows from props; a row picks, Cancel leaves, Use a PIN opens the keypad', () => {
    const approvers = slot();
    setup({ approvers });
    expect(screen.getByRole('dialog', { name: 'Approve as' })).toBeVisible();
    expect(screen.queryByTestId('scan-keypad')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Ana R\./ }));
    expect(approvers.onPick).toHaveBeenCalledWith('s2');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(approvers.onCancel).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Use a PIN' }));
    expect(approvers.onUsePin).toHaveBeenCalledOnce();
    expect(screen.getByTestId('scan-keypad')).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'Manager PIN' })).toBeVisible();
  });

  it('Back on the keypad returns to Approve as', () => {
    setup({ approvers: slot() });
    fireEvent.click(screen.getByRole('button', { name: 'Use a PIN' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('dialog', { name: 'Approve as' })).toBeVisible();
  });

  it('is not reachable from a Kiosk or Screen entry', () => {
    render(
      <KioskPinSheet
        mode="your-pin"
        // @ts-expect-error the Kiosk entry has no approvers slot
        approvers={slot()}
        onApprove={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByRole('dialog', { name: 'Approve as' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Your PIN' })).toBeVisible();
  });
});

describe('waitLine', () => {
  it('rounds up to a minute and tops out at 1 hour', () => {
    expect(waitLine(61_000)).toBe('2 min');
    expect(waitLine(1_000)).toBe('1 min');
    expect(waitLine(3_000_000)).toBe('50 min');
    expect(waitLine(3_540_001)).toBe('1 hour');
  });
});
