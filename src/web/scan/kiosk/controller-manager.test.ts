import { expect, it } from 'vitest';
import { CONFIG, privateReview, T0 } from './fixtures.test-support.ts';
import { attemptId, current, now, setup, tag } from './manager-test-fixture.ts';

it('requires a new badge and personal PIN before a separate server-proved presentation', async () => {
  const f = setup();
  await f.open();
  expect(f.staffBadge).toHaveBeenCalledWith({
    read: { code: 'badge', method: 'wedge' },
    requirePersonalPin: true,
  });
  await f.pin(false);
  expect(f.manager.challenge).toHaveBeenCalledWith(attemptId, expect.any(AbortSignal));
  expect(f.controller.getState().screen).toMatchObject({ s: 'manager', step: 'handoff' });
  await f.tap();
  expect(f.manager.reserve).not.toHaveBeenCalled();
  await f.ready();
  expect(f.staffBadgePin).toHaveBeenCalledWith({ challenge: 'badge', pin: '482193' });
  expect(f.controller.getState().screen).toMatchObject({ s: 'manager', step: 'tap', until: now });
  f.controller.read('camera-code', 'camera');
  await f.clock.advance(0);
  expect(f.manager.open).not.toHaveBeenCalled();
  await f.tap();
  const proof = f.manager.open.mock.calls[0]?.[0];
  expect(proof?.actionId).toBe('entry');
  expect(proof?.idempotencyKey).toBe(f.manager.reserve.mock.calls[0]?.[0].idempotencyKey);
  expect(f.manager.open).toHaveBeenCalledWith(proof, expect.any(AbortSignal), 'handoff');
  expect(JSON.stringify(f.controller.getState())).not.toContain(attemptId);
  expect(f.controller.getState().screen).toMatchObject({ s: 'manager', step: 'choices' });
  const epoch = f.controller.getState().epoch;
  f.controller.dispatch({ type: 'managerAction', epoch, action: 'skip' });
  expect(f.manager.resolve).not.toHaveBeenCalled();
  f.controller.dispatch({ type: 'managerAction', epoch, action: 'reset' });
  await f.clock.advance(0);
  expect(f.manager.resolve).toHaveBeenCalledWith(current, 'reset', expect.any(AbortSignal));
  expect(f.controller.getState().screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
  expect(f.server.staff.staffSignOut).toHaveBeenCalledTimes(1);
  f.controller.stop();
});

it('retains only the availability of a private staff review across a help request', async () => {
  const f = setup();
  await f.open(true);
  expect(f.staffBadge).toHaveBeenCalledWith({
    read: { code: 'badge', method: 'wedge' },
    requirePersonalPin: true,
  });
  await f.pin();
  expect(f.controller.getState().screen).toMatchObject({ s: 'manager', step: 'tap' });
  expect(JSON.stringify(f.controller.getState())).not.toContain('guest');
  expect(JSON.stringify(f.controller.getState())).not.toContain(attemptId);
  await f.tap();
  expect(f.manager.open).toHaveBeenCalledWith(
    expect.objectContaining({ reference: 'opaque' }),
    expect.any(AbortSignal),
    'handoff',
  );
  f.controller.stop();
});

it('uses the original review only after a direct decline, without showing it on the desk screen', async () => {
  const f = setup();
  f.api.profilePreflight.mockResolvedValueOnce(privateReview);
  f.controller.read('guest', 'camera');
  await f.clock.advance(0);
  f.controller.dispatch({
    type: 'profileFinish',
    epoch: f.controller.getState().epoch,
    result: 'desk',
  });
  expect(f.controller.getState().screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
  expect(JSON.stringify(f.controller.getState())).not.toContain('attempt');
  f.controller.dispatch({ type: 'open', to: 'staff' });
  f.controller.read('badge', 'hid');
  await f.clock.advance(0);
  await f.pin();
  expect(f.manager.challenge).toHaveBeenCalledWith('attempt', expect.any(AbortSignal));
  await f.tap();
  expect(f.manager.open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ reference: 'opaque' }),
    expect.any(AbortSignal),
    'handoff',
  );
  f.controller.stop();
});

it('does not activate private review for a desk result without a confirmed referral', async () => {
  const f = setup();
  f.api.profilePreflight.mockResolvedValueOnce({ step: 'desk' });
  await f.open();
  expect(f.staffBadge).toHaveBeenCalledWith({ read: { code: 'badge', method: 'wedge' } });
  await f.pin();
  expect(f.controller.getState().screen).toMatchObject({ s: 'staff', phase: 'menu' });
  expect(f.manager.reserve).not.toHaveBeenCalled();
  f.controller.stop();
});

it('clears the referral after a hidden page, offline event or a different guest', async () => {
  for (const end of ['done', 'offline', 'new-guest']) {
    const f = setup();
    f.controller.read('first', 'camera');
    await f.clock.advance(0);
    expect(JSON.stringify(f.controller.getState())).not.toContain(attemptId);
    if (end === 'done') f.controller.hide();
    if (end === 'offline') {
      f.controller.dispatch({ type: 'net', online: false });
      f.controller.dispatch({ type: 'net', online: true });
    }
    if (end === 'new-guest') {
      f.api.profilePreflight.mockResolvedValueOnce({ step: 'desk' });
      f.controller.read('other', 'camera');
      await f.clock.advance(0);
    }
    f.controller.dispatch({ type: 'open', to: 'staff' });
    f.controller.read('badge', 'hid');
    await f.clock.advance(0);
    expect(f.staffBadge).toHaveBeenCalledWith({ read: { code: 'badge', method: 'wedge' } });
    f.controller.stop();
  }
});

it.each(['live', 'reader-unavailable'] as const)(
  'keeps manager review closed for %s devices',
  async (reason) => {
    const f = setup(true, reason !== 'reader-unavailable', reason === 'live' ? 'live' : 'test');
    await f.open();
    await f.pin();
    expect(f.manager.challenge).not.toHaveBeenCalled();
    expect(f.manager.reserve).not.toHaveBeenCalled();
    expect(f.controller.getState().screen).toMatchObject({ s: 'staff', phase: 'menu' });
    f.controller.stop();
  },
);

it('keeps the existing staff flow when the approved bridge is unavailable', async () => {
  const f = setup(false);
  await f.open();
  expect(f.staffBadge).toHaveBeenCalledWith({ read: { code: 'badge', method: 'wedge' } });
  await f.pin();
  expect(f.controller.getState().screen).toMatchObject({ s: 'staff', phase: 'menu' });
  expect(f.manager.reserve).not.toHaveBeenCalled();
  f.controller.stop();
});

it.each(['wrong-role', 'expired', 'no-challenge'] as const)(
  'closes a %s manager sign-in',
  async (reason) => {
    const f = setup();
    if (reason === 'no-challenge')
      f.staffBadge.mockResolvedValueOnce({
        staff: { name: 'Dana', role: 'manager' },
        expiresAt: now,
      });
    if (reason === 'wrong-role')
      f.staffBadgePin.mockResolvedValueOnce({
        staff: { name: 'Dana', role: 'desk' },
        expiresAt: now,
      });
    if (reason === 'expired')
      f.staffBadgePin.mockResolvedValueOnce({
        staff: { name: 'Dana', role: 'manager' },
        expiresAt: T0,
      });
    await f.open();
    await f.pin();
    expect(f.controller.getState().screen).toEqual({ s: 'home' });
    expect(f.manager.reserve).not.toHaveBeenCalled();
    expect(f.server.staff.staffSignOut).toHaveBeenCalledTimes(1);
    f.controller.stop();
  },
);

it('requires a fresh second presentation, clears local details at expiry and rejects stale saves', async () => {
  const f = setup();
  await f.open();
  await f.pin();
  await f.tap();
  const epoch = f.controller.getState().epoch;
  f.controller.dispatch({ type: 'managerAction', epoch, action: 'card' });
  await f.tap();
  expect(f.manager.reserve).toHaveBeenCalledTimes(1);
  expect(f.manager.card.reserve).toHaveBeenCalledTimes(1);
  expect(f.controller.getState().screen).toMatchObject({ s: 'manager', step: 'form' });
  expect(JSON.stringify(f.controller.getState())).not.toContain(tag.uid);
  await f.clock.advance(CONFIG.idle.resetS * 1000);
  f.controller.dispatch({ type: 'managerSave', epoch, values: { full_name: 'Sample A' } });
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  expect(f.manager.card.save).not.toHaveBeenCalled();
  expect(f.manager.cancel).toHaveBeenCalledExactlyOnceWith(current);
  expect(f.server.staff.staffSignOut).toHaveBeenCalledTimes(1);
  f.controller.stop();
});

it('drops the entire staff review if the second tap changes cases', async () => {
  const f = setup();
  await f.open();
  await f.pin();
  await f.tap();
  f.controller.dispatch({
    type: 'managerAction',
    epoch: f.controller.getState().epoch,
    action: 'card',
  });
  f.manager.card.preview.mockResolvedValueOnce({
    caseId: 'different',
    revision: 1,
    presentation: 'review',
    recipient: 'Arc',
    purpose: 'day_pass_eligibility',
    hint: '4821',
    outputs: ['full_name'],
    expiresAt: now,
  });
  await f.tap();
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  expect(f.manager.card.save).not.toHaveBeenCalled();
  expect(f.manager.cancel).toHaveBeenCalledExactlyOnceWith(current);
  f.controller.stop();
});

it('never treats a denied physical proof or a plain identifier as a case', async () => {
  const f = setup();
  await f.open();
  await f.pin();
  f.manager.reserve.mockRejectedValueOnce(new Error('Proof unavailable'));
  await f.tap();
  expect(f.manager.open).not.toHaveBeenCalled();
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  expect(f.server.staff.staffSignOut).toHaveBeenCalledOnce();
  f.controller.stop();
});

it('blocks a stale personal PIN challenge and removes the privilege even with ongoing touches', async () => {
  const f = setup();
  await f.open();
  await f.clock.advance(30_000);
  await f.pin();
  expect(f.staffBadgePin).not.toHaveBeenCalled();
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  f.controller.stop();
  const second = setup();
  await second.open();
  await second.pin();
  await second.tap();
  for (let step = 0; step < 3; step++) {
    await second.clock.advance(20_000);
    second.controller.dispatch({ type: 'touch' });
    if (step < 2)
      expect(second.controller.getState().screen).toMatchObject({ s: 'manager', step: 'choices' });
  }
  expect(second.controller.getState().screen).toEqual({ s: 'home' });
  expect(second.manager.cancel).toHaveBeenCalledWith(current);
  expect(second.server.staff.staffSignOut).toHaveBeenCalledOnce();
  second.controller.stop();
});

it('closes an armed review when the reader is changed or switched off', async () => {
  for (const changed of ['epoch', 'disabled']) {
    const f = setup();
    await f.open();
    await f.pin();
    const config = f.controller.getState().config!;
    f.controller.dispatch({
      type: 'config',
      config: {
        ...config,
        readerEpoch: changed === 'epoch' ? 1 : 0,
        nfcReader: { ...config.nfcReader, use: changed !== 'disabled' },
      },
    });
    await f.tap();
    expect(f.manager.reserve).not.toHaveBeenCalled();
    expect(f.manager.cancelChallenge).toHaveBeenCalledOnce();
    expect(f.controller.getState().screen).toEqual({ s: 'home' });
    f.controller.stop();
  }
});

it('wipes the account handoff and cancels it before a different visitor', async () => {
  const f = setup();
  await f.open();
  await f.pin(false);
  f.controller.hide();
  expect(f.manager.cancelChallenge).toHaveBeenCalledExactlyOnceWith('handoff');
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  await f.ready();
  await f.tap();
  expect(f.manager.arm).not.toHaveBeenCalled();
  expect(f.manager.open).not.toHaveBeenCalled();
  f.controller.stop();
});
it('closes a late challenge without reopening the QR', async () => {
  const f = setup();
  await f.open();
  let release: () => void = () => {};
  f.manager.challenge.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ challengeId: 'late', locator: 'B'.repeat(43), expiresAt: now });
      }),
  );
  await f.pin(false);
  f.controller.dispatch({ type: 'done' });
  release();
  await f.clock.advance(0);
  expect(f.manager.cancelChallenge).toHaveBeenCalledExactlyOnceWith('late');
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  f.controller.stop();
});
