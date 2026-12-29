import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { type CustomerProps, ProfileCustomer, type ReviewRequest } from './profile-customer.tsx';

const request: ReviewRequest = {
  attemptId: 'attempt',
  termsDigest: 'b'.repeat(43),
  recipient: 'Northwind',
  audience: 'Front desk',
  purpose: 'day_pass_eligibility',
  required: true,
  askAt: 'first_scan',
  outputs: ['portrait', 'age_threshold', 'city'],
  use: 'ongoing',
  history: 'permitted_portraits',
  updates: 'follow_updates',
  durationSeconds: 300,
  retention: 'Until checkout',
  ageThreshold: 18,
  expiresAt: 2_000_080_000_000,
};
afterEach(() => vi.useRealTimers());
function mount(kiosk = false) {
  const profileCustomer = vi
    .fn<CustomerProps['api']['profileCustomer']>()
    .mockResolvedValue({ step: 'stopped' });
  const finish = vi.fn();
  const view = render(
    <ProfileCustomer request={request} api={{ profileCustomer }} onFinish={finish} kiosk={kiosk} />,
  );
  return { ...view, profileCustomer, finish, user: userEvent.setup() };
}
it('rotates the complete panel, only asks for named outputs, and sends a hold without creating account consent', async () => {
  const { user, container, profileCustomer, finish } = mount();
  expect(screen.getByText('Required to check in with this pass · Front desk')).toBeVisible();
  expect(screen.getByText('Age 18 or older')).toBeVisible();
  expect(screen.queryByText('Date of birth')).toBeNull();
  expect(screen.getByText('Previous photos')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Rotate screen' }));
  expect(container.querySelector('[data-rotated]')).toContainElement(
    screen.getByRole('button', { name: 'Accept' }),
  );
  await user.click(screen.getByRole('button', { name: 'Decline' }));
  expect(profileCustomer).toHaveBeenCalledWith(
    'attempt',
    { operation: 'decline', termsDigest: request.termsDigest },
    expect.any(AbortSignal),
  );
  expect(finish).toHaveBeenCalledExactlyOnceWith('desk');
  expect(container.querySelector('[data-rotated]')).toBeNull();
});
it('keeps Lobby upright and requires a private return after the shared Accept button', async () => {
  const { user, profileCustomer, finish, container } = mount(true);
  profileCustomer.mockResolvedValueOnce({
    step: 'private',
    locator: 'A'.repeat(43),
    expiresAt: request.expiresAt,
  });
  expect(screen.queryByRole('button', { name: 'Rotate screen' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Accept' }));
  expect(finish).not.toHaveBeenCalled();
  expect(profileCustomer).toHaveBeenCalledWith(
    'attempt',
    { operation: 'handoff', termsDigest: request.termsDigest },
    expect.any(AbortSignal),
  );
  expect(container.textContent).not.toContain('A'.repeat(43));
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(finish).toHaveBeenCalledExactlyOnceWith('refresh');
});
it('cancels on lost connectivity and drops late handoff answers', async () => {
  const { user, profileCustomer, finish } = mount();
  type Handoff = { step: 'private'; locator: string; expiresAt: number };
  let resolve!: (response: Handoff) => void;
  profileCustomer.mockReturnValueOnce(
    new Promise<Handoff>((done) => {
      resolve = done;
    }),
  );
  await user.click(screen.getByRole('button', { name: 'Accept' }));
  act(() => window.dispatchEvent(new Event('offline')));
  expect(profileCustomer).toHaveBeenLastCalledWith('attempt', { operation: 'cancel' });
  expect(finish).toHaveBeenCalledExactlyOnceWith('cancel');
  await act(async () =>
    resolve({ step: 'private', locator: 'A'.repeat(43), expiresAt: request.expiresAt }),
  );
  expect(screen.queryByText('Done')).toBeNull();
});
it('expires a visit without waiting for the next input', () => {
  vi.useFakeTimers({ now: request.expiresAt - 1 });
  const { finish } = mount();
  act(() => vi.advanceTimersByTime(1));
  expect(finish).toHaveBeenCalledExactlyOnceWith('cancel');
});

it('blocks a decision when the deadline has passed before the timer runs', () => {
  vi.useFakeTimers({ now: request.expiresAt - 1000 });
  const { finish, profileCustomer } = mount();
  vi.setSystemTime(request.expiresAt);
  fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
  expect(profileCustomer).toHaveBeenCalledExactlyOnceWith('attempt', { operation: 'cancel' });
  expect(finish).toHaveBeenCalledExactlyOnceWith('cancel');
  expect(screen.queryByText('Northwind')).toBeNull();
});

it('discards a phone handoff resolved after the deadline even if the timer is delayed', async () => {
  vi.useFakeTimers({ now: request.expiresAt - 1000 });
  const { finish, profileCustomer } = mount(true);
  profileCustomer.mockResolvedValueOnce({
    step: 'private',
    locator: 'A'.repeat(43),
    expiresAt: request.expiresAt,
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    vi.setSystemTime(request.expiresAt);
  });
  expect(finish).toHaveBeenCalledExactlyOnceWith('cancel');
  expect(screen.queryByText('Confirm on your phone')).toBeNull();
});

it('has a keyboard-reachable reading area before the decisions and clears it on Back', () => {
  const { finish } = mount();
  expect(screen.getByRole('region', { name: 'Requested details' })).toHaveAttribute(
    'tabindex',
    '0',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(finish).toHaveBeenCalledExactlyOnceWith('cancel');
  expect(screen.queryByText('Northwind')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
});
