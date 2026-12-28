import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { fixtureCounts, fixtureInput } from '../machine/fixtures.test-support.ts';
import {
  review as customer,
  grant,
  staff,
  setup as visitSetup,
} from '../profile/visit-test-fixtures.ts';
import { PartyDock } from './party-dock.tsx';

const review = {
  approvalId: 'approved',
  idempotencyKey: '01900000-0000-7000-8000-000000000001',
  admitted: 3,
  included: 0,
};
function setup(method: 'camera' | 'wedge' = 'camera') {
  const runtime = visitSetup();
  runtime.api.profilePreflight.mockResolvedValue({ step: 'none' });
  const request = vi
    .fn()
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce({ receiptId: 'receipt', admitted: 3, replay: false });
  const stats = vi.fn();
  const onCounts = vi.fn();
  const api = { request, stats } as unknown as ScanApi;
  const input = { ...fixtureInput(), method, code: 'member' };
  const dock = (scope: string) => (
    <StrictMode>
      <PartyDock
        api={api}
        input={input}
        runtime={runtime}
        scope={scope}
        configRev={1}
        onCounts={onCounts}
        done={() => undefined}
      />
    </StrictMode>
  );
  const view = render(dock('desk'));
  return { ...runtime, request, stats, onCounts, dock, view, user: userEvent.setup() };
}

it('shows two independently approved tickets and sends only the exact confirmed party', async () => {
  const { request, user, view, api } = setup();
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  expect(request.mock.calls[0]?.[4].signal.aborted).toBe(false);
  expect(request.mock.calls[0]?.[3]).toEqual({ code: 'member', method: 'camera' });
  expect(request).toHaveBeenCalledOnce();
  await user.click(await screen.findByRole('button', { name: 'Admit 3 2 tickets' }));
  expect(api.profilePreflight).toHaveBeenCalledExactlyOnceWith(
    {
      input: { code: 'member', method: 'camera' },
      actionId: 'check_in',
      idempotencyKey: review.idempotencyKey,
      partyApproval: review.approvalId,
    },
    expect.any(AbortSignal),
  );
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

it.each(['camera', 'wedge'] as const)(
  'joins a matched %s sponsor and included guests once',
  async (method) => {
    const { request, user, api, visit, claims, act: single } = setup(method);
    request
      .mockReset()
      .mockResolvedValueOnce({ ...review, included: 2 })
      .mockResolvedValueOnce({ receiptId: 'receipt', admitted: 3, replay: false });
    api.profilePreflight
      .mockResolvedValueOnce(customer)
      .mockResolvedValueOnce(staff)
      .mockResolvedValueOnce(grant);
    await user.click(screen.getByRole('button', { name: 'Review party' }));
    expect(api.profilePreflight).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Admit 3 2 included' }));
    expect(visit.snapshot()).toEqual(customer);
    expect(claims.route({ method: 'camera', code: 'next guest' })).toBe(true);
    expect(request).toHaveBeenCalledOnce();
    await act(async () => visit.respond('refresh'));
    expect(visit.snapshot()).toEqual({ step: 'staff', attemptId: 'attempt' });
    visit.respond('staff');
    expect(request).toHaveBeenCalledOnce();
    await act(async () => visit.respond('matched'));
    expect(await screen.findByText('Admitted 3')).toBeVisible();
    const input = { method, code: 'member' };
    const expected = { input, actionId: 'check_in', idempotencyKey: review.idempotencyKey };
    expect(api.profilePreflight.mock.calls.map(([body]) => body)).toEqual(
      Array(3).fill({ ...expected, partyApproval: review.approvalId }),
    );
    expect(request.mock.calls[1]?.[3]).toEqual({
      ...expected,
      approvalId: review.approvalId,
      continuation: 'attempt',
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(single).not.toHaveBeenCalled();
    expect(claims.held()).toBe(false);
  },
);

async function retryMixedParty() {
  const fixture = setup();
  const { request, user, api, visit, stats } = fixture;
  request
    .mockReset()
    .mockResolvedValueOnce({ ...review, included: 1 })
    .mockRejectedValueOnce(
      new ScanApiError({ status: 0, code: 'network', detail: 'Lost response.' }),
    )
    .mockResolvedValueOnce({ receiptId: 'receipt', admitted: 3, replay: true, counts: null });
  api.profilePreflight.mockResolvedValueOnce(staff).mockResolvedValueOnce(grant);
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  await user.click(await screen.findByRole('button', { name: 'Admit 3 1 included · 1 ticket' }));
  visit.respond('staff');
  await act(async () => visit.respond('matched'));
  const counts = fixtureCounts({ today: 45 });
  let resolveCounts!: (value: typeof counts) => void;
  let rejectCounts!: (error: Error) => void;
  stats.mockReturnValueOnce(
    new Promise<typeof counts>((resolve, reject) => {
      resolveCounts = resolve;
      rejectCounts = reject;
    }),
  );
  await user.click(await screen.findByRole('button', { name: 'Retry admission' }));
  expect(await screen.findByText('Already admitted')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();
  expect(request.mock.calls[1]?.[3]).toMatchObject({ continuation: 'attempt' });
  expect(request.mock.calls[2]?.[3]).toEqual(request.mock.calls[1]?.[3]);
  expect(api.profilePreflight).toHaveBeenCalledTimes(2);
  expect(stats).toHaveBeenCalledOnce();
  return { ...fixture, counts, resolveCounts, rejectCounts };
}

it('recovers the original admission and reads current counts once', async () => {
  const { request, counts, resolveCounts, onCounts } = await retryMixedParty();
  await act(async () => resolveCounts(counts));
  expect(onCounts).toHaveBeenCalledExactlyOnceWith(counts);
  expect(request).toHaveBeenCalledTimes(3);
});

it('keeps the receipt when refreshing counts fails', async () => {
  const { request, rejectCounts, onCounts } = await retryMixedParty();
  await act(async () => rejectCounts(new Error('Offline')));
  expect(screen.getByText('Already admitted')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Retry admission' })).toBeNull();
  expect(onCounts).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(3);
});

it.each(['dismissal', 'scope change', 'staff change', 'wrong configuration'])(
  'discards a replay count after %s',
  async (reason) => {
    const { user, view, dock, visit, counts, resolveCounts, onCounts } = await retryMixedParty();
    if (reason === 'dismissal') await user.click(screen.getByRole('button', { name: 'Done' }));
    if (reason === 'scope change') view.rerender(dock('other desk'));
    if (reason === 'staff change') visit.invalidate();
    await act(async () =>
      resolveCounts(reason === 'wrong configuration' ? { ...counts, configRev: 2 } : counts),
    );
    expect(onCounts).not.toHaveBeenCalled();
  },
);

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

it('invalidates a reviewed party on a staff change before any consent or submission', async () => {
  const { request, user, api, visit } = setup();
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  const confirm = await screen.findByRole('button', { name: 'Admit 3 2 tickets' });
  visit.invalidate();
  await user.click(confirm);
  expect(await screen.findByText('See desk')).toBeVisible();
  expect(api.profilePreflight).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
});

it('drops a late group answer after a claim reset and leaves only a way to close', async () => {
  const { request, user, claims } = setup();
  let answer: () => void = () => {};
  request
    .mockReset()
    .mockResolvedValueOnce(review)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ receiptId: 'receipt', admitted: 3, replay: false });
        }),
    );
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  await user.click(await screen.findByRole('button', { name: 'Admit 3 2 tickets' }));
  expect(claims.route({ method: 'wedge', code: 'next' })).toBe(true);
  claims.reset();
  expect(request.mock.calls[1]?.[4].signal.aborted).toBe(true);
  await act(async () => answer());
  expect(await screen.findByText('See desk')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();
  expect(screen.queryByText('Admitted 3')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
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
