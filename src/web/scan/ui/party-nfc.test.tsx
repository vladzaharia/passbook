import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import {
  fixtureCard,
  fixtureCounts,
  fixtureInput,
  fixtureState,
} from '../machine/fixtures.test-support.ts';
import { canReviewParty, partyInput } from '../machine/party-input.ts';
import { answerOf, at, requestKey, step } from '../machine/reduce.test-support.ts';
import { setup as visitSetup } from '../profile/visit-test-fixtures.ts';
import { PartyDock, usePartyDock } from './party-dock.tsx';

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
  const counts = fixtureCounts();
  const update = vi.fn();
  const request = vi
    .fn()
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce({ receiptId: 'receipt', admitted: 3, replay: false, counts });
  const loop = resolveMember(true);
  expect(canReviewParty(loop)).toBe(true);
  const input = loop.input;
  expect(input).toEqual(physical());
  const user = userEvent.setup();
  const { unmount } = render(
    <PartyDock
      api={{ request } as unknown as ScanApi}
      input={input}
      onCounts={update}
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
  expect(update).toHaveBeenCalledWith(counts);
  unmount();
  expect(request.mock.calls[1]?.[4].signal.aborted).toBe(true);
});
it('keeps the newer count if a prior session refresh comes back after the receipt', () => {
  const prior = fixtureCounts({ asOf: 1 });
  const current = fixtureCounts({ asOf: 2 });
  const state = fixtureState({ counts: prior });
  const next = step(state, { type: 'counts', counts: current }).state;
  expect(next.counts).toEqual(current);
  expect(step(next, { type: 'counts', counts: prior }).state.counts).toEqual(current);
});

it('keeps review through a layout change and drops it when the desk or read changes', async () => {
  const api = {
    request: vi.fn().mockResolvedValue({
      approvalId: 'approved',
      idempotencyKey: '01900000-0000-7000-8000-000000000001',
      admitted: 2,
      included: 1,
    }),
  };
  const runtime = visitSetup();
  function Desk({ scope, wide, id }: { scope: string; wide?: boolean; id: string }) {
    const actions = usePartyDock({
      scope,
      input: { ...physical(), id },
      api: api as unknown as ScanApi,
      done: () => undefined,
      runtime,
    });
    return wide ? <aside>{actions}</aside> : <div>{actions}</div>;
  }
  const user = userEvent.setup();
  const { rerender } = render(<Desk scope="first" id="one" />);
  const review = () => screen.getByRole('button', { name: 'Review party' });
  await user.click(review());
  await screen.findByRole('button', { name: /Admit 2/ });
  rerender(<Desk scope="first" id="one" wide />);
  expect(screen.getByRole('button', { name: /Admit 2/ })).toBeVisible();
  expect(api.request).toHaveBeenCalledOnce();
  rerender(<Desk scope="second" id="one" wide />);
  expect(api.request.mock.calls[0]?.[4].signal.aborted).toBe(true);
  await user.click(review());
  await screen.findByRole('button', { name: /Admit 2/ });
  rerender(<Desk scope="second" id="two" wide />);
  expect(review()).toBeVisible();
  expect(api.request.mock.calls[1]?.[4].signal.aborted).toBe(true);
  expect(api.request).toHaveBeenCalledTimes(2);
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
    .mockResolvedValueOnce({ receiptId: 'receipt', admitted: 2, replay: true, counts: null });
  const update = vi.fn();
  const user = userEvent.setup();
  render(
    <PartyDock
      api={{ request } as unknown as ScanApi}
      runtime={visitSetup()}
      input={physical()}
      onCounts={update}
      done={() => undefined}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Review party' }));
  await user.click(await screen.findByRole('button', { name: /Admit 2/ }));
  await user.click(await screen.findByRole('button', { name: 'Retry admission' }));
  expect(await screen.findByText('Already admitted')).toBeVisible();
  expect(update).not.toHaveBeenCalled();
  expect(request.mock.calls[2]?.[3]).toEqual(request.mock.calls[1]?.[3]);
  expect(request.mock.calls.map((row) => row[1])).toEqual([
    '/parties/review',
    '/parties',
    '/parties',
  ]);
});

it.each(['basic', 'secure'] as const)(
  'opens explicit party review for a %s tag check',
  async (assurance) => {
    const request = step(fixtureState({ posture: 'desk' }), { type: 'read', input: physical() });
    const event = answerOf(requestKey(request.cmds), 'heads_up', 'check_required', {
      scanId: null,
      card: fixtureCard({ mode: 'test' }),
      partyReady: true,
      tag: { hint: '5566', assurance, scope: 'pass' },
      flags: ['Tag check'],
      overridable: false,
    });
    const result = step(request.state, event, at(5));
    expect(result.state.loop.s).toBe('member');
    if (result.state.loop.s !== 'member') throw new Error('Expected member');
    expect(result.state.loop.input).toEqual(physical());
    expect(result.state.loop.partyTagCheck).toBe(assurance);
    expect(canReviewParty(result.state.loop)).toBe(true);
    expect(result.cmds.some((cmd) => cmd.c === 'act')).toBe(false);
    const api = vi.fn();
    render(
      <PartyDock
        api={{ request: api } as unknown as ScanApi}
        input={result.state.loop.input}
        tagCheck={result.state.loop.partyTagCheck}
        runtime={visitSetup()}
        done={() => undefined}
      />,
    );
    expect(
      screen.getByRole('button', {
        name:
          assurance === 'basic' ? /Review party.*Check Basic tag/ : /Review party.*Check TrueTag/,
      }),
    ).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  },
);

it('keeps other holds, ambiguous results and action answers out of party review', () => {
  const base = {
    scanId: null,
    card: fixtureCard({ mode: 'test' }),
    partyReady: true as const,
    tag: { hint: '5566', assurance: 'basic' as const, scope: 'pass' as const },
    flags: ['Tag check'],
    overridable: false,
  };
  const variants = [
    { partyReady: undefined },
    { flags: [] },
    { flags: ['Tag check', 'Other'] },
    { replay: true },
    { scanId: 'scan' },
    { overridable: true },
    { card: fixtureCard({ mode: 'live' }) },
    { tag: null },
  ];
  for (const variant of variants) {
    const request = step(fixtureState({ posture: 'desk' }), { type: 'read', input: physical() });
    const result = step(
      request.state,
      answerOf(requestKey(request.cmds), 'heads_up', 'check_required', { ...base, ...variant }),
      at(5),
    );
    expect(result.state.loop.s).not.toBe('member');
  }
  for (const reason of ['needs_approval', 'not_found'] as const) {
    const request = step(fixtureState({ posture: 'desk' }), { type: 'read', input: physical() });
    expect(
      step(request.state, answerOf(requestKey(request.cmds), 'heads_up', reason, base), at(5)).state
        .loop.s,
    ).not.toBe('member');
  }
  for (const input of [
    { ...physical(), method: 'wedge' as const },
    { ...physical(), passId: 'picked' },
    { ...physical(), tag: { ...tag, incomplete: true } },
  ]) {
    const request = step(fixtureState({ posture: 'desk' }), { type: 'read', input });
    expect(
      step(
        request.state,
        answerOf(requestKey(request.cmds), 'heads_up', 'check_required', base),
        at(5),
      ).state.loop.s,
    ).not.toBe('member');
  }
  const action = step(fixtureState({ posture: 'door' }), { type: 'read', input: physical() });
  expect(action.cmds).toContainEqual(expect.objectContaining({ c: 'act' }));
  expect(
    step(action.state, answerOf(requestKey(action.cmds), 'heads_up', 'check_required', base), at(5))
      .state.loop.s,
  ).not.toBe('member');
});
