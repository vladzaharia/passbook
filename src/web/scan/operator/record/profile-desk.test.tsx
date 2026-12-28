import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import type { ScanApi } from '../../api/scan-api.ts';
import { ProfileDesk } from './profile-desk.tsx';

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
  return { api, finish };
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
