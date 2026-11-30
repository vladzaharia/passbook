import { QueryClient } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { managedSession } from '../../admin/scanning/sessions/test-fixtures.ts';
import { CoreProviders } from '../../lib/core-providers.tsx';
import { ApiError } from '../../lib/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { sessionFixture } from './session.test-support.ts';
import { StaffStart } from './staff-start.tsx';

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
});
