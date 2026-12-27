import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { fixtureCard, fixtureInput } from '../machine/fixtures.test-support.ts';
import { PartyDock } from './party-dock.tsx';
import { canReviewParty, partyInput } from './party-input.ts';

const tag = { uid: '04112233445566', tech: 'a' as const, source: 'native' as const };
const read = { method: 'nfc' as const, tag };

it('leaves ordinary individual admissions, blocked and ambiguous reads on their normal controls', () => {
  const loop = {
    s: 'member' as const,
    input: { ...fixtureInput(), ...read },
    card: fixtureCard(),
    band: null,
    picker: null,
    held: null,
    since: 1,
    locked: false,
  };
  expect(canReviewParty(loop)).toBe(false);
  expect(canReviewParty({ ...loop, partyReady: true })).toBe(true);
  expect(canReviewParty({ ...loop, partyReady: true, locked: true })).toBe(false);
  expect(canReviewParty({ ...loop, partyReady: true, held: fixtureInput() })).toBe(false);
});

it('keeps the same tag only in memory through review and explicit staff confirmation', async () => {
  const review = {
    approvalId: 'approved',
    idempotencyKey: '01900000-0000-7000-8000-000000000001',
    admitted: 3,
    included: 2,
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce({ receiptId: 'receipt', admitted: 3, replay: false });
  const input = { ...fixtureInput(), ...read };
  const user = userEvent.setup();
  const { unmount } = render(
    <PartyDock api={{ request } as unknown as ScanApi} input={input} done={() => undefined} />,
  );
  expect(request).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  expect(request.mock.calls[0]?.[3]).toEqual(read);
  expect(request.mock.calls[0]?.[4].sensitive).toBe(true);
  expect(request).toHaveBeenCalledOnce();
  await user.click(await screen.findByRole('button', { name: /Admit 3/ }));
  expect(request.mock.calls[1]?.[3]).toEqual({
    approvalId: review.approvalId,
    idempotencyKey: review.idempotencyKey,
    input: read,
    actionId: 'check_in',
  });
  expect(request.mock.calls[1]?.[4].sensitive).toBe(true);
  expect(await screen.findByText('Admitted 3')).toBeVisible();
  unmount();
  expect(request.mock.calls[1]?.[4].signal.aborted).toBe(true);
});
it('never recasts a typed ID, partial NFC read, local stop or code as a physical tag', () => {
  const input = { ...fixtureInput(), ...read };
  expect(partyInput({ ...input, passId: 'picked' })).toBeNull();
  expect(partyInput({ ...input, local: 'not_found' })).toBeNull();
  expect(partyInput({ ...input, method: 'wedge' })).toBeNull();
  expect(partyInput({ ...fixtureInput(), method: 'nfc', code: 'text' })).toBeNull();
});
it('retries the same approved admission after a lost response without reopening review', async () => {
  const review = {
    approvalId: 'approved',
    idempotencyKey: '01900000-0000-7000-8000-000000000001',
    admitted: 2,
    included: 1,
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce(review)
    .mockRejectedValueOnce(
      new ScanApiError({ code: 'network', status: 0, detail: 'No connection.' }),
    )
    .mockResolvedValueOnce({ receiptId: 'receipt', admitted: 2, replay: true });
  const user = userEvent.setup();
  render(
    <PartyDock
      api={{ request } as unknown as ScanApi}
      input={{ ...fixtureInput(), ...read }}
      done={() => undefined}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  await user.click(await screen.findByRole('button', { name: /Admit 2/ }));
  await user.click(await screen.findByRole('button', { name: 'Retry admission' }));
  expect(await screen.findByText('Already admitted')).toBeVisible();
  expect(request.mock.calls[2]?.[3]).toEqual(request.mock.calls[1]?.[3]);
  expect(request.mock.calls.map((row) => row[1])).toEqual([
    '/parties/review',
    '/parties',
    '/parties',
  ]);
});
