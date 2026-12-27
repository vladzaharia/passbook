import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import type { ScanApi } from '../api/scan-api.ts';
import { fixtureInput } from '../machine/fixtures.test-support.ts';
import { PartyDock } from './party-dock.tsx';

const review = {
  approvalId: 'approved',
  idempotencyKey: '01900000-0000-7000-8000-000000000001',
  admitted: 3,
  included: 0,
};
function setup() {
  const request = vi
    .fn()
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce({ receiptId: 'receipt', admitted: 3, replay: false });
  const api = { request } as unknown as ScanApi;
  const input = { ...fixtureInput(), method: 'camera' as const, code: 'member' };
  const view = render(
    <StrictMode>
      <PartyDock api={api} input={input} done={() => undefined} />
    </StrictMode>,
  );
  return { request, view, user: userEvent.setup() };
}

it('shows two independently approved tickets and sends only the exact confirmed party', async () => {
  const { request, user, view } = setup();
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  expect(request.mock.calls[0]?.[4].signal.aborted).toBe(false);
  expect(request.mock.calls[0]?.[3]).toEqual({ code: 'member', method: 'camera' });
  expect(request).toHaveBeenCalledOnce();
  await user.click(await screen.findByRole('button', { name: 'Admit 3 2 tickets' }));
  expect(request.mock.calls[1]?.[3]).toEqual({
    approvalId: review.approvalId,
    idempotencyKey: review.idempotencyKey,
    input: { code: 'member', method: 'camera' },
    actionId: 'check_in',
  });
  expect(await screen.findByText('Admitted 3')).toBeVisible();
  expect(request).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(request.mock.calls[0]?.[4].signal.aborted).toBe(true);
});

it('does not admit a late review on the next visit', async () => {
  const { request, user, view } = setup();
  let release: () => void = () => {};
  request.mockReset().mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve(review);
      }),
  );
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  view.unmount();
  await act(async () => release());
  expect(request.mock.calls[0]?.[4].signal.aborted).toBe(true);
  expect(request).toHaveBeenCalledOnce();
});

it.each([
  [1, '1 included · 1 ticket'],
  [2, '2 included'],
] as const)(
  'distinguishes %i included guests from independent tickets',
  async (included, summary) => {
    const { request, user } = setup();
    request.mockReset().mockResolvedValueOnce({ ...review, included });
    await user.click(screen.getByRole('button', { name: 'Review party' }));
    expect(await screen.findByRole('button', { name: `Admit 3 ${summary}` })).toBeEnabled();
    expect(request).toHaveBeenCalledOnce();
  },
);
