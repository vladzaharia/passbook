import { expect, it, vi } from 'vitest';
import type { ScanApi } from '../api/scan-api.ts';
import { managerDesk } from './manager-desk.ts';
import { tag } from './manager-test-fixture.ts';

const id = '01900000-0000-7000-8000-000000000001';
const operation = '01900000-0000-7000-8000-000000000002';
const challenge = { challengeId: 'handoff', locator: 'H'.repeat(43), expiresAt: 2000 };
const proof = { presentation: 'A'.repeat(43), state: 'reserved', expiresAt: 1500 };
const current = {
  caseId: 'case',
  presentationId: 'tap',
  revision: 1,
  expiresAt: 2000,
  choices: ['reset'],
};
function setup(basic = false) {
  const calls = vi
    .fn()
    .mockResolvedValueOnce(challenge)
    .mockResolvedValueOnce({
      actionId: 'entry',
      idempotencyKey: operation,
      signature: 'B'.repeat(43),
      expiresAt: 1700,
    });
  if (!basic) calls.mockResolvedValueOnce(proof);
  calls.mockResolvedValueOnce(basic ? { ...current, choices: ['card'] } : current);
  const lookup = vi.fn().mockResolvedValue({ actionId: 'entry' });
  const device = { request: calls as ScanApi['request'], kioskProfileAttemptAction: lookup };
  const session = new AbortController();
  const { signal } = session;
  const desk = managerDesk(
    device,
    () => id,
    () => 1000,
    basic,
  );
  const start = async () => {
    await desk.challenge('referral', signal);
    await desk.arm(challenge.challengeId, operation, signal);
    return desk.reserve(
      {
        tag: basic ? { uid: tag.uid, source: tag.source, tech: tag.tech } : tag,
        idempotencyKey: operation,
      },
      signal,
    );
  };
  return { desk, calls, lookup, session, signal, start };
}
it('requires fresh handoff and a single reservation under the resolved action', async () => {
  const { desk, calls, lookup, signal, start } = setup();
  await expect(desk.reserve({ tag, idempotencyKey: operation }, signal)).rejects.toThrow();
  const reserved = await start();
  expect(lookup).toHaveBeenCalledExactlyOnceWith(
    { attemptId: 'referral' },
    { signal, sensitive: true, retry: false },
  );
  expect(calls.mock.calls[0]?.[3]).toEqual({ attemptId: 'referral', idempotencyKey: id });
  expect(calls.mock.calls[1]?.[3]).toEqual({ actionId: 'entry', idempotencyKey: operation });
  await expect(desk.open({ ...reserved }, signal, challenge.challengeId)).rejects.toThrow();
  await expect(desk.open(reserved, signal, 'other')).rejects.toThrow();
  await expect(desk.open(reserved, signal, challenge.challengeId)).resolves.toEqual(current);
  expect(calls.mock.calls[3]?.[3]).toEqual({
    challengeId: 'handoff',
    idempotencyKey: operation,
    presentation: proof.presentation,
  });
  await expect(desk.open(reserved, signal, challenge.challengeId)).rejects.toThrow();
  expect(calls).toHaveBeenCalledTimes(4);
});

it('sends the original operation and continuation once, under the active case only', async () => {
  const f = setup();
  const reserved = await f.start();
  const opened = await f.desk.open(reserved, f.signal, challenge.challengeId);
  const body = { caseId: opened.caseId, idempotencyKey: id, continuation: 'one-use' };
  await expect(f.desk.admit({ ...body, caseId: 'other' }, f.signal)).rejects.toThrow();
  await expect(f.desk.admit(body, new AbortController().signal)).rejects.toThrow();
  f.calls.mockRejectedValueOnce(new Error('Lost response'));
  await expect(f.desk.admit(body, f.signal)).rejects.toThrow('Lost response');
  await expect(f.desk.admit(body, f.signal)).rejects.toThrow();
  expect(f.calls).toHaveBeenCalledTimes(5);
  expect(f.calls.mock.calls[4]).toEqual([
    'POST',
    '/kiosk/staff/profile-desk/admit',
    expect.anything(),
    body,
    { sensitive: true, retry: false, signal: f.signal },
  ]);
});

it('wipes the pending reservation and challenge on a closed staff screen', async () => {
  const f = setup();
  const reserved = await f.start();
  f.session.abort();
  await f.desk.cancelChallenge(challenge.challengeId);
  await expect(f.desk.open(reserved, f.signal, challenge.challengeId)).rejects.toThrow();
  expect(f.calls.mock.calls.slice(3).map((c) => c[1])).toEqual([
    '/kiosk/staff/profile-desk/challenge/cancel',
    '/kiosk/staff/profile-presentations/cancel',
  ]);
});
it('never starts an account handoff for an unqualified manager', async () => {
  const f = setup();
  f.lookup.mockRejectedValueOnce(new Error('Manager required'));
  await expect(f.start()).rejects.toThrow('Manager required');
  expect(f.calls).not.toHaveBeenCalled();
});

it('routes Basic only to the private desk and requires a second tap for card details', async () => {
  const f = setup(true);
  const first = await f.start();
  const opened = await f.desk.open(first, f.signal, challenge.challengeId);
  expect(f.calls.mock.calls[2]?.[3]).toEqual({
    challengeId: challenge.challengeId,
    idempotencyKey: operation,
    basic: { uid: tag.uid },
  });
  const card = f.desk.card!;
  f.calls.mockResolvedValueOnce({
    actionId: 'entry',
    idempotencyKey: id,
    signature: 'B'.repeat(43),
    expiresAt: 1700,
  });
  f.calls.mockResolvedValueOnce({
    caseId: current.caseId,
    revision: 1,
    presentation: 'second',
    recipient: 'Arc',
    purpose: 'day_pass_eligibility',
    hint: '4821',
    outputs: ['full_name'],
    expiresAt: 1700,
  });
  await card.arm(opened, id, f.signal);
  await expect(card.preview(opened, first, f.signal)).rejects.toThrow();
  const second = await card.reserve(
    { tag: { uid: tag.uid, source: tag.source, tech: tag.tech }, idempotencyKey: id },
    f.signal,
  );
  const notice = await card.preview(opened, second, f.signal);
  expect(f.calls.mock.calls[4]?.[3]).toMatchObject({
    evidence: { kind: 'basic', uid: tag.uid },
    idempotencyKey: id,
  });
  expect(f.calls.mock.calls.map((c) => c[1])).not.toContain('/kiosk/staff/profile-presentations');
  f.session.abort();
  await expect(card.save(opened, notice, { full_name: 'Sample A' }, f.signal)).rejects.toThrow();
});
