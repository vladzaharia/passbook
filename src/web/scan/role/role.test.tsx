import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FORBIDDEN_MESSAGE } from '../../../shared/copy/states.ts';
import { ApiError } from '../../lib/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { FlipSheet } from './flip-sheet.tsx';
import { RoleUnlock } from './role-unlock.tsx';

const apiWith = (setRole: ReturnType<typeof vi.fn>) => ({ setRole }) as unknown as ScanApi;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('device flip client', () => {
  it('asks the server to show the customer screen, then reloads the session', async () => {
    const setRole = vi.fn().mockResolvedValue({});
    const refetch = vi.fn().mockResolvedValue(undefined);
    render(<FlipSheet open api={apiWith(setRole)} refetch={refetch} onClose={() => {}} />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Show to customer' })[0] as Element);
    });
    expect(setRole).toHaveBeenCalledWith({ role: 'customer' });
    expect(refetch).toHaveBeenCalled();
  });

  it('holds before asking, and opens the PIN sheet when the server wants one', async () => {
    const setRole = vi
      .fn()
      .mockRejectedValue(new ApiError({ status: 403, code: 'UNLOCK_REQUIRED' }));
    render(<RoleUnlock api={apiWith(setRole)} refetch={vi.fn()} />);
    const hold = screen.getByRole('button', { name: 'Hold to switch back' });
    fireEvent.pointerDown(hold);
    fireEvent.pointerUp(hold);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(setRole).not.toHaveBeenCalled();
    fireEvent.pointerDown(hold);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(setRole).toHaveBeenCalledWith({ role: 'scan' });
    expect(screen.getByRole('dialog', { name: 'Your PIN' })).toBeTruthy();
    expect(screen.getByText('Back to scanning?')).toBeTruthy();
  });

  it('sends the PIN with the unlock, and says how many tries are left when it is wrong', async () => {
    const setRole = vi
      .fn()
      .mockRejectedValueOnce(new ApiError({ status: 403, code: 'UNLOCK_REQUIRED' }))
      .mockRejectedValueOnce(
        new ApiError({ status: 400, code: 'PIN_INVALID', fields: { triesLeft: '2' } }),
      )
      .mockResolvedValue({});
    const refetch = vi.fn().mockResolvedValue(undefined);
    render(<RoleUnlock api={apiWith(setRole)} refetch={refetch} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Hold to switch back' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const type = async (digits: string) => {
      for (const d of digits) fireEvent.click(screen.getByRole('button', { name: d }));
      await act(async () => {});
    };
    await type('111111');
    expect(setRole).toHaveBeenLastCalledWith({ role: 'scan', unlock: { pin: '111111' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong PIN. 2 tries left.');
    await type('222222');
    expect(refetch).toHaveBeenCalled();
  });
});

describe('a refused unlock', () => {
  it("shows the server's refusal, not a PIN failure", async () => {
    const setRole = vi
      .fn()
      .mockRejectedValueOnce(new ApiError({ status: 403, code: 'UNLOCK_REQUIRED' }))
      .mockRejectedValueOnce(new ApiError({ status: 403, code: 'FORBIDDEN' }));
    render(<RoleUnlock api={apiWith(setRole)} refetch={vi.fn()} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Hold to switch back' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    for (const d of '111111') fireEvent.click(screen.getByRole('button', { name: d }));
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/Couldn't check the PIN/)).toBeNull();
    expect(screen.getByText(FORBIDDEN_MESSAGE)).toBeTruthy();
  });
});

describe('change mode', () => {
  it('says where the other modes are set', () => {
    render(<FlipSheet open api={apiWith(vi.fn())} refetch={vi.fn()} onClose={() => {}} />);
    expect(screen.getByText(/set by an admin/)).toBeTruthy();
    expect(screen.getByText('Change mode')).toBeTruthy();
  });
});
