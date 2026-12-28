import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { fixtureCard, fixtureInput, fixtureState } from '../machine/fixtures.test-support.ts';
import { answerOf, at, requestKey, step } from '../machine/reduce.test-support.ts';
import { setup as visitSetup } from '../profile/visit-test-fixtures.ts';
import { PartyDock } from './party-dock.tsx';
import { canReviewParty, partyInput } from './party-input.ts';

const tag = { uid: '04112233445566', tech: 'a' as const, source: 'native' as const };
const read = { method: 'nfc' as const, tag };
const physical = () => {
  const { id, at } = fixtureInput();
  return { id, at, sig: `t:${tag.uid}`, ...read };
};

function resolveMember(party: boolean) {
  const request = step(fixtureState({ posture: 'desk' }), { type: 'read', input: physical() });
  expect(request.cmds).toContainEqual(expect.objectContaining({ c: 'resolve' }));
  const answer = answerOf(requestKey(request.cmds), 'ready', null, {
    card: fixtureCard({ mode: 'test' }),
    ...(party ? { partyReady: true as const } : {}),
    tag: { hint: '5566', assurance: 'basic', scope: 'pass' },
  });
  const { loop } = step(request.state, answer, at(5)).state;
  if (loop.s !== 'member') throw new Error('Expected a member review');
  return loop;
}

it('pins the resolved pass only for an ordinary member action', () => {
  const loop = resolveMember(false);
  expect(loop.input.passId).toBe(loop.card.passId);
  expect(canReviewParty(loop)).toBe(false);
});

it('ignores individual shortcuts and queued confirmations while a party awaits review', () => {
  const loop = resolveMember(true);
  const pending = fixtureState({ posture: 'desk', loop });
  const pick = { type: 'pick', actionId: 'add_stamp' } as const;
  const picked = step(pending, pick, at(45));
  expect(picked.cmds).toEqual([]);
  expect(picked.state.loop).toEqual(loop);
  const stale = { ...loop, picker: { actionId: 'add_stamp', amount: 1 } };
  const confirmed = step({ ...pending, loop: stale }, { type: 'confirm' }, at(50));
  expect(confirmed.cmds).toEqual([]);
  expect(confirmed.state.loop).toEqual(stale);
  expect(step(pending, { type: 'dismiss' }, at(55)).state.loop.s).toBe('ready');
  const ordinary = { ...pending, loop: resolveMember(false) };
  expect(step(ordinary, pick, at(60)).cmds).toContainEqual(expect.objectContaining({ c: 'act' }));
});

it('leaves ordinary individual admissions, blocked and ambiguous reads on their normal controls', () => {
  const loop = {
    s: 'member' as const,
    input: physical(),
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
  const loop = resolveMember(true);
  expect(canReviewParty(loop)).toBe(true);
  const input = loop.input;
  expect(input).toEqual(physical());
  const user = userEvent.setup();
  const { unmount } = render(
    <PartyDock
      api={{ request } as unknown as ScanApi}
      input={input}
      runtime={visitSetup()}
      done={() => undefined}
    />,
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
  const input = physical();
  expect(partyInput({ ...input, passId: 'picked' })).toBeNull();
  expect(partyInput({ ...input, local: 'not_found' })).toBeNull();
  expect(partyInput({ ...input, tag: { ...tag, incomplete: true } })).toBeNull();
  expect(partyInput({ ...input, ticketProof: 'seat' })).toBeNull();
  expect(partyInput({ ...input, code: 'different' })).toBeNull();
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
      runtime={visitSetup()}
      input={physical()}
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
