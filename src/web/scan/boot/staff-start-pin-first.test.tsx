import { QueryClient } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { CoreProviders } from '../../lib/core-providers.tsx';
import { installDomShims } from '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { sessionFixture } from './session.test-support.ts';
import { StaffStart } from './staff-start.tsx';

installDomShims();

const mount = (signIn = vi.fn<ScanApi['staffSignIn']>()) =>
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

describe('staff sign-in is the PIN first', () => {
  it('opens on the PIN pad with a visible way to sign in by name', async () => {
    mount();
    expect(screen.getByText('Enter your PIN')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Staff member' })).toBeNull();
    const byName = screen.getByRole('button', { name: 'Sign in by name' });
    await userEvent.setup().click(byName);
    expect(screen.getByRole('combobox', { name: 'Staff member' })).toBeInTheDocument();
  });

  it('a PIN alone signs in without a name', async () => {
    const signIn = vi.fn<ScanApi['staffSignIn']>().mockResolvedValue(undefined as never);
    mount(signIn);
    const user = userEvent.setup();
    for (const digit of '123456') await user.click(screen.getByRole('button', { name: digit }));
    expect(signIn).toHaveBeenCalledWith({ pin: '123456' });
  });

  it('the badge sheet row that opens the PIN pad says PIN, not name', () => {
    expect(SCAN_BADGE_COPY.namePin).not.toMatch(/name/i);
  });
});
