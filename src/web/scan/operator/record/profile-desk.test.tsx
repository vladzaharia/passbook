import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScanApi } from '../../api/scan-api.ts';
import { ProfileDesk } from './profile-desk.tsx';
import { ProfileDeskReview } from './profile-desk-review.tsx';

vi.mock('../../../ui/qr-tile.tsx', () => ({
  QrTile: ({ value }: { value: string }) => <span data-testid="qr-value">{value}</span>,
}));
vi.mock('./profile-review.tsx', () => ({ ProfileReviewFields: () => <p>Private details</p> }));
const input = {
  input: { method: 'manual' as const, passId: 'pass' },
  actionId: 'check_in',
  idempotencyKey: '00000000-0000-7000-8000-000000000001',
};
const locator = 'A'.repeat(43);
afterEach(() => vi.useRealTimers());

function fixture() {
  const expiresAt = Date.now() + 60_000;
  const api = {
    createProfileDeskChallenge: vi.fn(async () => ({
      challengeId: 'challenge',
      locator,
      expiresAt,
    })),
    openProfileDesk: vi.fn(async () => ({
      caseId: 'case',
      presentationId: 'presentation',
      revision: 1,
      expiresAt,
      choices: ['skip', 'reset'],
    })),
    resolveProfileDesk: vi.fn(async (body: { choice: { action: string } }) =>
      body.choice.action === 'skip'
        ? { caseId: 'case', revision: 2, step: 'continue', continuation: 'skip' }
        : { caseId: 'case', revision: 2, step: 'reopen', invitationId: 'invite' },
    ),
    cancelProfileReset: vi.fn(async () => ({ cancelled: true })),
    cancelProfileDesk: vi.fn(),
    cancelProfileDeskChallenge: vi.fn(),
    openProfileReset: vi.fn(async () => ({
      step: 'display',
      receiptId: 'view',
      expiresAt: Date.now() + 15_000,
      use: 'once',
      outputs: [{ output: 'full_name', value: 'Alex Example' }],
    })),
    recordProfileReset: vi.fn(
      async (_body: {
        invitationId: string;
        receiptId: string;
        outcome: string;
        idempotencyKey: string;
      }) => ({ step: 'continue', continuation: 'invite' }),
    ),
  };
  const finish = vi.fn();
  render(
    <StrictMode>
      <ProfileDesk api={api as unknown as ScanApi} preflight={input} onFinish={finish} />
    </StrictMode>,
  );
  return { api, finish, expiresAt };
}
async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Start' }));
  expect(await screen.findByTestId('qr-value')).toHaveTextContent(`/account#desk=${locator}`);
  await user.click(screen.getByRole('button', { name: 'Check confirmation' }));
  await screen.findByRole('button', { name: 'Skip once' });
}
it('uses the original operation for a single staff skip', async () => {
  const user = userEvent.setup();
  const { api, finish } = fixture();
  await open(user);
  expect(api.createProfileDeskChallenge).toHaveBeenCalledWith(
    expect.objectContaining({
      selectedPassId: input.input.passId,
      actionId: 'check_in',
      admissionOperationKey: input.idempotencyKey,
    }),
    expect.anything(),
  );
  await user.click(screen.getByRole('button', { name: 'Skip once' }));
  expect(finish).toHaveBeenCalledWith(
    expect.objectContaining({ step: 'continue', continuation: 'skip' }),
  );
});
it('opens a separate reset review before returning its continuation', async () => {
  const user = userEvent.setup();
  const { api, finish } = fixture();
  await open(user);
  await user.click(screen.getByRole('button', { name: 'Ask again' }));
  await user.click(await screen.findByRole('button', { name: 'Check request' }));
  expect(await screen.findByText('Private details')).toBeInTheDocument();
  expect(finish).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Match' }));
  expect(api.recordProfileReset).toHaveBeenCalledWith(
    expect.objectContaining({ invitationId: 'invite', receiptId: 'view', outcome: 'matched' }),
    expect.anything(),
  );
  expect(finish).toHaveBeenCalledWith({ step: 'continue', continuation: 'invite' });
});
it('retries a lost reset outcome with the same receipt and operation key', async () => {
  const user = userEvent.setup();
  const { api, finish } = fixture();
  api.recordProfileReset.mockRejectedValueOnce(new Error('offline'));
  await open(user);
  await user.click(screen.getByRole('button', { name: 'Ask again' }));
  await user.click(await screen.findByRole('button', { name: 'Check request' }));
  await screen.findByText('Private details');
  await user.click(screen.getByRole('button', { name: 'Match' }));
  expect(screen.queryByText('Private details')).not.toBeInTheDocument();
  await user.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(api.recordProfileReset).toHaveBeenCalledTimes(2);
  expect(api.recordProfileReset.mock.calls[0]?.[0]).toEqual(
    api.recordProfileReset.mock.calls[1]?.[0],
  );
  expect(finish).toHaveBeenCalledWith({ step: 'continue', continuation: 'invite' });
});
it('cancels an outstanding reset before leaving the desk', async () => {
  const user = userEvent.setup();
  const { api, finish } = fixture();
  await open(user);
  await user.click(screen.getByRole('button', { name: 'Ask again' }));
  await screen.findByRole('button', { name: 'Check request' });
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(api.cancelProfileReset).toHaveBeenCalledWith(
    { invitationId: 'invite' },
    expect.anything(),
  );
  expect(finish).toHaveBeenCalledWith({ step: 'cancel' });
});

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

it('clears the QR and revokes an expired challenge even if confirmation is still pending', async () => {
  vi.useFakeTimers();
  const { api, finish, expiresAt } = fixture();
  let respond!: (value: Awaited<ReturnType<typeof api.openProfileDesk>>) => void;
  api.openProfileDesk.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        respond = resolve;
      }),
  );
  await click('Start');
  await click('Check confirmation');
  expect(screen.getByTestId('qr-value')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.queryByTestId('qr-value')).toBeNull();
  expect(screen.queryByText(locator)).toBeNull();
  expect(api.cancelProfileDeskChallenge).toHaveBeenCalledWith(
    expect.objectContaining({ challengeId: 'challenge' }),
  );
  await act(async () => {
    respond({ caseId: 'late', presentationId: 'pass', revision: 1, expiresAt, choices: ['skip'] });
  });
  expect(api.cancelProfileDesk).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'late' }));
  expect(screen.queryByRole('button', { name: 'Skip once' })).toBeNull();
  expect(finish).toHaveBeenCalledExactlyOnceWith({ step: 'cancel' });
});

it('replaces the challenge deadline with the case deadline when the customer confirms', async () => {
  vi.useFakeTimers();
  const { api, finish, expiresAt } = fixture();
  api.createProfileDeskChallenge.mockResolvedValueOnce({
    challengeId: 'challenge',
    locator,
    expiresAt: expiresAt - 30_000,
  });
  await click('Start');
  await click('Check confirmation');
  act(() => vi.advanceTimersByTime(30_000));
  expect(screen.getByRole('button', { name: 'Skip once' })).toBeEnabled();
  act(() => vi.advanceTimersByTime(30_000));
  expect(screen.queryByRole('button', { name: 'Skip once' })).toBeNull();
  expect(api.cancelProfileDeskChallenge).not.toHaveBeenCalled();
  expect(api.cancelProfileDesk).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'case' }));
  expect(finish).toHaveBeenCalledExactlyOnceWith({ step: 'cancel' });
});

it('immediately clears a reset review when the device goes offline', async () => {
  const { api, finish } = fixture();
  await click('Start');
  await click('Check confirmation');
  await click('Ask again');
  await click('Check request');
  expect(screen.getByText('Private details')).toBeInTheDocument();
  fireEvent(window, new Event('offline'));
  expect(screen.queryByText('Private details')).toBeNull();
  expect(api.cancelProfileReset).toHaveBeenCalledExactlyOnceWith(
    { invitationId: 'invite' },
    expect.anything(),
  );
  expect(finish).toHaveBeenCalledExactlyOnceWith({ step: 'cancel' });
});

it('drops a late reset response after going offline during a staff review', async () => {
  let respond!: (value: Awaited<ReturnType<ScanApi['openProfileReset']>>) => void;
  const api = {
    openProfileReset: vi.fn<ScanApi['openProfileReset']>(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    ),
  };
  const finish = vi.fn();
  render(
    <ProfileDeskReview api={api as unknown as ScanApi} invitationId="invite" onFinish={finish} />,
  );
  await click('Check request');
  fireEvent(window, new Event('offline'));
  expect(api.openProfileReset.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => {
    respond({
      step: 'display',
      receiptId: 'view',
      expiresAt: Date.now() + 15_000,
      use: 'once',
      outputs: [{ output: 'full_name', value: 'Alex Example' }],
    });
  });
  expect(screen.queryByText('Private details')).toBeNull();
  expect(finish).toHaveBeenCalledExactlyOnceWith({ step: 'cancel' });
});
