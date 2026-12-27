import { expect, it } from 'vitest';
import { privateReview } from './fixtures.test-support.ts';
import { current, now, setup } from './manager-test-fixture.ts';

const continuation = { step: 'continue', continuation: 'one-use' } as const;
async function choose(
  action: 'skip' | 'reset' | 'card',
  direct = false,
  prepare?: (manager: ReturnType<typeof setup>['manager']) => void,
) {
  const f = setup();
  prepare?.(f.manager);
  f.manager.open.mockResolvedValueOnce({ ...current, choices: ['reset', 'skip', 'card'] });
  f.manager.resolve.mockResolvedValueOnce(continuation);
  if (direct) {
    f.api.profilePreflight.mockResolvedValueOnce(privateReview);
    f.controller.read('guest', 'hid');
    await f.clock.advance(0);
    f.controller.dispatch({
      type: 'profileFinish',
      epoch: f.controller.getState().epoch,
      result: 'desk',
    });
    f.controller.dispatch({ type: 'open', to: 'staff' });
    f.controller.read('badge', 'hid');
    await f.clock.advance(0);
  } else await f.open();
  await f.pin();
  await f.tap();
  const epoch = f.controller.getState().epoch;
  f.controller.dispatch({ type: 'managerAction', epoch, action });
  f.controller.dispatch({ type: 'managerAction', epoch, action });
  return { ...f, epoch };
}

it.each([true, false])(
  'redeems the original visit once after a skip (direct decline: %s)',
  async (direct) => {
    const f = await choose('skip', direct);
    await f.clock.advance(0);
    const idempotencyKey = f.api.scan.mock.calls[0]?.[0].scanId;
    expect(idempotencyKey).toBeTruthy();
    expect(f.api.profilePreflight.mock.calls[0]?.[0].idempotencyKey).toBe(idempotencyKey);
    expect(f.manager.reserve.mock.calls[0]?.[0].idempotencyKey).not.toBe(idempotencyKey);
    expect(f.manager.admit).toHaveBeenCalledExactlyOnceWith(
      { caseId: 'case', idempotencyKey, continuation: 'one-use' },
      expect.any(AbortSignal),
    );
    expect(f.api.scan).toHaveBeenCalledOnce();
    expect(f.controller.getState().screen).toMatchObject({
      s: 'view',
      view: { screen: 'welcome', card: { band: 'in' } },
    });
    expect(JSON.stringify(f.controller.getState())).not.toContain(idempotencyKey);
    expect(f.server.staff.staffSignOut).toHaveBeenCalledOnce();
    f.controller.stop();
  },
);

it('never redeems a reset even if a continuation is returned', async () => {
  const f = await choose('reset');
  await f.clock.advance(0);
  expect(f.manager.admit).not.toHaveBeenCalled();
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  f.controller.stop();
});

it('admits a newly recorded card only after the second tap and successful save', async () => {
  const f = await choose('card');
  await f.tap();
  expect(f.manager.admit).not.toHaveBeenCalled();
  f.controller.dispatch({ type: 'managerSave', epoch: f.epoch, values: { full_name: 'Sample A' } });
  await f.clock.advance(0);
  expect(f.manager.admit).toHaveBeenCalledExactlyOnceWith(
    {
      caseId: 'case',
      continuation: 'continuation',
      idempotencyKey: f.api.scan.mock.calls[0]?.[0].scanId,
    },
    expect.any(AbortSignal),
  );
  expect(JSON.stringify(f.controller.getState())).not.toContain('Sample A');
  f.controller.stop();
});

it.each(['matched', 'mismatch'] as const)(
  'only redeems an existing card after a matched review (%s)',
  async (outcome) => {
    const f = await choose('card');
    f.manager.card.preview.mockResolvedValueOnce({
      caseId: 'case',
      revision: 1,
      presentation: 'review',
      recipient: 'Arc',
      purpose: 'day_pass_eligibility',
      hint: '4821',
      outputs: ['full_name'],
      expiresAt: now,
      existing: true,
    });
    f.manager.card.view.mockResolvedValueOnce({
      receiptId: 'receipt',
      values: { full_name: 'Sample A' },
      expiresAt: now,
    });
    f.manager.card.outcome.mockResolvedValueOnce(continuation);
    await f.tap();
    expect(f.manager.admit).not.toHaveBeenCalled();
    f.controller.dispatch({ type: 'managerOutcome', epoch: f.epoch, outcome });
    await f.clock.advance(0);
    expect(f.manager.admit).toHaveBeenCalledTimes(outcome === 'matched' ? 1 : 0);
    expect(JSON.stringify(f.controller.getState())).not.toContain('Sample A');
    f.controller.stop();
  },
);

it.each(['denied', 'ambiguous', 'unexpected'] as const)(
  'fails safely on %s admission without replaying the scan',
  async (reason) => {
    const f = await choose('skip', false, (manager) => {
      if (reason === 'ambiguous') manager.admit.mockRejectedValueOnce(new Error('No response'));
      else
        manager.admit.mockResolvedValueOnce(
          reason === 'denied'
            ? { screen: 'see_desk', overridable: true }
            : { screen: 'welcome', greet: 'Sample A' },
        );
    });
    await f.clock.advance(0);
    expect(f.manager.admit).toHaveBeenCalledOnce();
    expect(f.api.scan).toHaveBeenCalledOnce();
    expect(f.server.staff.staffSignOut).toHaveBeenCalledOnce();
    const screen = f.controller.getState().screen;
    if (reason === 'ambiguous') expect(screen).toEqual({ s: 'home' });
    else expect(screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
    expect(JSON.stringify(screen)).not.toContain('overridable');
    f.controller.stop();
  },
);

it('discards a late successful response after the device is hidden', async () => {
  let release = () => {};
  const f = await choose('skip', false, (manager) => {
    manager.admit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ screen: 'welcome', card: { band: 'in' } });
        }),
    );
  });
  await f.clock.advance(0);
  expect(f.manager.admit).toHaveBeenCalledOnce();
  f.controller.hide();
  expect(f.manager.admit.mock.calls[0]?.[1].aborted).toBe(true);
  release();
  await f.clock.advance(0);
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  expect(f.server.staff.staffSignOut).toHaveBeenCalledOnce();
  f.controller.stop();
});

it('wipes the successful visit before the next guest and does not carry the manager session forward', async () => {
  const f = await choose('skip');
  await f.clock.advance(0);
  expect(f.controller.getState().screen).toMatchObject({
    s: 'view',
    view: { screen: 'welcome', card: { band: 'in' } },
  });
  f.controller.dispatch({ type: 'done' });
  expect(f.controller.getState().screen).toEqual({ s: 'home' });
  f.api.profilePreflight.mockResolvedValueOnce({ step: 'desk' });
  await f.open();
  expect(f.staffBadge).toHaveBeenLastCalledWith({ read: { code: 'badge', method: 'wedge' } });
  expect(f.manager.challenge).toHaveBeenCalledOnce();
  expect(f.manager.admit).toHaveBeenCalledOnce();
  f.controller.stop();
});

it.each(['mode', 'epoch', 'reader'] as const)(
  'drops an unused private referral on a %s change',
  async (property) => {
    const f = setup();
    f.controller.read('guest', 'camera');
    await f.clock.advance(0);
    const config = f.controller.getState().config!;
    f.controller.dispatch({
      type: 'config',
      config: {
        ...config,
        mode: property === 'mode' ? 'live' : 'test',
        readerEpoch: property === 'epoch' ? 1 : 0,
        nfcReader: { ...config.nfcReader, use: property !== 'reader' },
      },
    });
    expect(f.controller.getState().screen).toEqual({ s: 'home' });
    f.controller.dispatch({ type: 'config', config });
    f.controller.dispatch({ type: 'open', to: 'staff' });
    f.controller.read('badge', 'hid');
    await f.clock.advance(0);
    expect(f.staffBadge).toHaveBeenCalledExactlyOnceWith({
      read: { code: 'badge', method: 'wedge' },
    });
    expect(f.manager.challenge).not.toHaveBeenCalled();
    f.controller.stop();
  },
);
