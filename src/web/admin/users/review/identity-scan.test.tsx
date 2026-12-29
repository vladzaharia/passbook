import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/web/lib/api.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { openIdScanner, takeIdScan } from './handoff.ts';
import { IdentityScan } from './identity-scan.tsx';

installDomShims();

const current = {
  caseId: 'case-1',
  revision: 2,
  state: 'pending' as const,
  reviewUntil: Date.now() + 300_000,
  expiresAt: Date.now() + 600_000,
};
const self = {
  authenticated: true,
  amr: 'oidc',
  roles: ['admin'],
  user: { id: 'reviewer' },
  csrfToken: 'csrf',
};
const ref = {
  caseId: current.caseId,
  revision: current.revision,
  state: current.state,
  userId: 'target',
  adminId: 'reviewer',
  until: Date.now() + 60_000,
};

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.removeItem('passbook.review');
});

it('transfers only case references to a single scanner page and refuses an expired or malformed reference', () => {
  const go = vi.fn();
  expect(openIdScanner('reviewer', 'target', current, go)).toBe(true);
  expect(go).toHaveBeenCalledWith('/scan#identity-review');
  expect(takeIdScan()).toEqual({ ...ref, until: expect.any(Number) });
  expect(takeIdScan()).toBeNull();
  expect(openIdScanner('reviewer', 'reviewer', current, go)).toBe(false);
  expect(openIdScanner('reviewer', 'target', { ...current, reviewUntil: Date.now() - 1 }, go)).toBe(
    false,
  );
  sessionStorage.setItem('passbook.review', JSON.stringify({ ...ref, until: Date.now() - 1 }));
  expect(takeIdScan()).toBeNull();
  sessionStorage.setItem('passbook.review', JSON.stringify({ ...ref, observedDate: '1990-01-01' }));
  expect(takeIdScan()).toBeNull();
  expect(sessionStorage.getItem('passbook.review')).toBeNull();
  expect(go).toHaveBeenCalledTimes(1);
});

it.each(['identity', 'session', 'case', 'revision', 'state', 'expired', 'reviewer'])(
  'does not open an invalid %s',
  async (reason) => {
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce({
        ...self,
        ...(reason === 'identity' ? { user: { id: 'different' } } : {}),
        ...(reason === 'session' ? { amr: 'magic_link' } : {}),
      })
      .mockResolvedValue({
        request:
          reason === 'reviewer'
            ? null
            : {
                ...current,
                ...(reason === 'case' ? { caseId: 'case-2' } : {}),
                ...(reason === 'revision' ? { revision: 3 } : {}),
                ...(reason === 'state' ? { state: 'disputed' } : {}),
                ...(reason === 'expired' ? { reviewUntil: Date.now() - 1 } : {}),
              },
      });
    render(<IdentityScan ticket={ref} />);
    await screen.findByText('Open the case again from Users.');
    expect(screen.queryByLabelText('Birth date')).toBeNull();
    expect(screen.queryByText(current.caseId)).toBeNull();
    expect(get).toHaveBeenCalledTimes(reason === 'identity' || reason === 'session' ? 1 : 2);
  },
);

it('checks identity and case again before requesting a camera and drops a withdrawn assignment', async () => {
  const user = userEvent.setup();
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(self)
    .mockResolvedValueOnce({ request: current })
    .mockResolvedValueOnce(self)
    .mockResolvedValueOnce({ request: null });
  const post = vi.spyOn(api, 'post');
  const camera = vi.fn();
  const media = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: camera },
  });
  try {
    render(<IdentityScan ticket={ref} />);
    await user.click(await screen.findByRole('combobox'));
    await user.click(screen.getByRole('option', { name: 'Government ID' }));
    await user.click(screen.getByRole('button', { name: 'Scan US or Canadian ID with consent' }));
    await screen.findByText('Open the case again from Users.');
    expect(get).toHaveBeenCalledTimes(4);
    expect(camera).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  } finally {
    if (media) Object.defineProperty(navigator, 'mediaDevices', media);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
  }
});

it('clears the capture page on loss of visibility, including during a case refresh', async () => {
  const user = userEvent.setup();
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(self)
    .mockResolvedValueOnce({ request: current })
    .mockResolvedValue(self);
  const post = vi.spyOn(api, 'post');
  render(<IdentityScan ticket={ref} />);
  await screen.findByLabelText('Birth date');
  expect(screen.getByText(current.caseId)).toBeVisible();
  get.mockImplementationOnce(async () => {
    fireEvent(window, new Event('pagehide'));
    return self;
  });
  await user.click(screen.getByRole('button', { name: 'Reject' }));
  await waitFor(() => expect(screen.queryByLabelText('Birth date')).toBeNull());
  expect(screen.queryByText(current.caseId)).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('posts an explicit decision with the current personal session and the original subject', async () => {
  const user = userEvent.setup();
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(self)
    .mockResolvedValueOnce({ request: current })
    .mockResolvedValueOnce({ ...self, csrfToken: 'fresh' })
    .mockResolvedValueOnce({ request: current });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ state: 'disputed' });
  render(<IdentityScan ticket={ref} />);
  await user.click(await screen.findByRole('button', { name: 'Dispute' }));
  await screen.findByText('Correction disputed');
  expect(post).toHaveBeenCalledWith(
    '/api/v1/users/profile-corrections/case-1/review',
    expect.anything(),
    { expectedRevision: 2, expectedUserId: 'target', decision: 'dispute' },
    expect.objectContaining({
      headers: { 'x-passbook-account': 'reviewer', 'x-csrf-token': 'fresh' },
    }),
  );
  expect(screen.queryByLabelText('Birth date')).toBeNull();
});
