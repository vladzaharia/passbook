import { QueryClient } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { managedSession } from '../../admin/scanning/sessions/test-fixtures.ts';
import { CoreProviders } from '../../lib/core-providers.tsx';
import { ApiError } from '../../lib/errors.ts';
import { installDomShims } from '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { sessionFixture } from './session.test-support.ts';
import { StaffStart } from './staff-start.tsx';

installDomShims();
afterEach(() => vi.useRealTimers());

describe('staff lockout', () => {
  it('shows the wait in the session zone from the first locked frame, once', async () => {
    // 09:00 UTC; the wait is two hours, so it ends 11:00 UTC = 8:00 PM in Tokyo (3:00 AM in LA).
    vi.useFakeTimers({ shouldAdvanceTime: true, now: Date.UTC(2026, 10, 19, 9, 0) });
    const signIn = vi.fn<ScanApi['staffSignIn']>().mockRejectedValue(
      new ApiError({
        status: 429,
        code: 'RATE_LIMITED',
        detail: 'Too many wrong PINs. Try again later.',
        retryAfter: 7200,
      }),
    );
    const workspace = {
      session: { ...managedSession, timeZone: 'Asia/Tokyo' },
      device: managedSession.devices[0],
    } as unknown as NonNullable<ScanSession['workspace']>;
    render(
      <CoreProviders queryClient={new QueryClient()}>
        <StaffStart
          session={sessionFixture({ state: 'staff_required', workspace })}
          api={{ staffSignIn: signIn } as unknown as ScanApi}
          refetch={vi.fn()}
        />
      </CoreProviders>,
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    for (const digit of '000000') await user.click(screen.getByRole('button', { name: digit }));
    expect(await screen.findByText('Try again at 8:00 PM.')).toBeInTheDocument();
    expect(screen.getAllByText(/Try again at/)).toHaveLength(1);
  });

  it('by name: a refusal is one line, and the lock card replaces it', async () => {
    const signIn = vi
      .fn<ScanApi['staffSignIn']>()
      .mockRejectedValueOnce(
        new ApiError({ status: 422, code: 'STAFF_PIN_INVALID', detail: 'Wrong PIN.' }),
      )
      .mockRejectedValueOnce(
        new ApiError({
          status: 429,
          code: 'RATE_LIMITED',
          detail: 'Too many wrong PINs. Try again later.',
          retryAfter: 90,
        }),
      );
    render(
      <CoreProviders queryClient={new QueryClient()}>
        <StaffStart
          session={sessionFixture({
            state: 'staff_required',
            staffList: [{ id: 'staff-1', name: 'Door staff', role: 'door' }],
          })}
          api={{ staffSignIn: signIn } as unknown as ScanApi}
          refetch={vi.fn()}
        />
      </CoreProviders>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Not you? Pick your name' }));
    await user.click(screen.getByRole('combobox', { name: 'Staff member' }));
    await user.click(screen.getByRole('option', { name: 'Door staff' }));
    await user.type(screen.getByLabelText('PIN'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findAllByText('Wrong PIN.')).toHaveLength(1);
    expect(screen.queryByText(/Try again in/)).toBeNull();

    await user.type(screen.getByLabelText('PIN'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findAllByText(/Try again in 1:\d\d\./)).toHaveLength(1);
    expect(screen.queryByText(/Too many wrong PINs/)).toBeNull();
    expect(screen.queryByText('Wrong PIN.')).toBeNull();
  });
});
