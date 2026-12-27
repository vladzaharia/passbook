import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { BadgePinRequired } from '../api/scan-api-badge.ts';
import { toFail } from '../api/to-fail.ts';
import { createInputClaims } from '../input/claim.ts';
import { fixtureInput, states } from '../machine/fixtures.test-support.ts';
import { fakeClock, fakeDeps, flush } from '../machine/store.test-support.ts';
import { createScanStore } from '../machine/store.ts';
import { createVisitController } from './visit-controller.ts';
import { VisitPanel } from './visit-panel.tsx';
import { tag } from './visit-test-fixtures.ts';

vi.mock('../../ui/qr-tile.tsx', () => ({ QrTile: () => <span>Customer code</span> }));

async function check(eligible = true) {
  const clock = fakeClock(Date.now());
  const f = fakeDeps(clock);
  const claims = createInputClaims({ clock, ids: f.deps.ids, origins: [] });
  const expiresAt = clock.now() + 65_000;
  const grant = { overrideId: 'approval', expiresAt, actionId: 'check_in' };
  const api = {
    profilePreflight: vi
      .fn()
      .mockResolvedValue(eligible ? { step: 'desk', attemptId: 'private' } : { step: 'desk' }),
    profileCustomer: vi.fn().mockResolvedValue({ step: 'stopped' }),
    cancelProfileDeskChallenge: vi.fn().mockResolvedValue({ cancelled: true }),
    overrideStart: vi.fn().mockResolvedValue({
      challenge: 'challenge',
      expiresAt,
      summary: {
        profileActionId: 'check_in',
        holder: null,
        device: 'West entrance',
        action: 'one pass review',
        amount: null,
        max: null,
        reason: null,
      },
    }),
    overrideConfirm: vi
      .fn()
      .mockRejectedValueOnce(new BadgePinRequired('pin-request', expiresAt))
      .mockResolvedValue(grant),
    createProfileDeskChallenge: vi
      .fn()
      .mockResolvedValue({ challengeId: 'request', locator: 'A'.repeat(43), expiresAt }),
    openProfileDesk: vi.fn().mockResolvedValue({
      caseId: 'case',
      presentationId: 'fresh',
      revision: 1,
      expiresAt,
      choices: ['skip'],
    }),
    resolveProfileDesk: vi.fn().mockResolvedValue({ step: 'continue', continuation: 'one-skip' }),
    act: vi.fn(),
    undo: vi.fn(),
  };
  const transport = api as unknown as ScanApi;
  const visit = createVisitController(transport, claims, clock);
  const store = createScanStore({ ...f.deps, visit, toFail }, states.ready());
  f.api.act.mockRejectedValueOnce(new ApiError({ code: 'SCAN_PASS_CHANGED', status: 409 }));
  store.dispatch({ type: 'read', input: fixtureInput() });
  await flush();
  const panel = visit.snapshot();
  if (!panel) throw new Error('Visit unavailable');
  const renderStep = (enabled: boolean) => (
    <StrictMode>
      <VisitPanel api={transport} screen={panel} visit={visit} canApprove={enabled} />
    </StrictMode>
  );
  const ui = render(renderStep(true));
  return {
    store,
    claims,
    clock,
    visit,
    api,
    grant,
    actCall: f.api.act,
    disable: () => ui.rerender(renderStep(false)),
  };
}

it('requires a manager badge, PIN, fresh private confirmation and explicit action before resuming one admission', async () => {
  const { store, visit, claims, api, actCall } = await check();
  const user = userEvent.setup();
  const click = async (name: string) => user.click(await screen.findByRole('button', { name }));
  await click('Manager badge');
  expect(await screen.findByText('West entrance')).toBeInTheDocument();
  expect(api.overrideStart.mock.calls[0]?.[0]).toEqual({
    kind: 'profile',
    request: { attemptId: 'private', idempotencyKey: expect.any(String) },
  });
  act(() => {
    claims.route({ method: 'camera', code: 'PBR1G-badge', format: 'qr' });
  });
  await screen.findByTestId('scan-keypad');
  expect(api.overrideConfirm).toHaveBeenCalledTimes(1);
  for (const key of '587142') await click(key);
  await screen.findByText('Scan the same pass');
  expect(screen.queryByText('Get customer confirmation')).toBeNull();
  act(() => {
    expect(claims.route({ method: 'camera', code: fixtureInput().code ?? '', format: 'qr' })).toBe(
      true,
    );
  });
  await screen.findByRole('button', { name: 'Get customer confirmation' });
  expect(screen.queryByTestId('scan-keypad')).toBeNull();
  expect(api.act).not.toHaveBeenCalled();
  expect(api.undo).not.toHaveBeenCalled();
  expect(actCall).toHaveBeenCalledTimes(1);
  expect(api.openProfileDesk).not.toHaveBeenCalled();
  await click('Get customer confirmation');
  await screen.findByText('Customer code');
  const approval = { overrideId: 'approval' };
  expect(api.createProfileDeskChallenge.mock.calls[0]?.[0]).toEqual(
    expect.objectContaining({
      actionId: 'check_in',
      approval,
      admissionOperationKey: actCall.mock.calls[0]?.[0].idempotencyKey,
    }),
  );
  expect(screen.queryByText('A'.repeat(43))).toBeNull();
  expect(screen.queryByText('Skip once')).toBeNull();
  await click('Check confirmation');
  expect(api.openProfileDesk.mock.calls[0]?.[0]).toEqual(
    expect.objectContaining({ challengeId: 'request', approval }),
  );
  expect(screen.queryByText('Add to this card only')).toBeNull();
  expect(actCall).toHaveBeenCalledTimes(1);
  actCall.mockRejectedValueOnce(new TypeError('Lost response'));
  await click('Skip once');
  await flush();
  expect(visit.active()).toBe(false);
  expect(actCall.mock.calls[1]?.[0]).toMatchObject({
    continuation: 'one-skip',
    actionId: 'check_in',
  });
  await store.retryUnsure();
  await flush();
  expect(actCall.mock.calls[2]?.[0]).toEqual(actCall.mock.calls[1]?.[0]);
  expect(api.resolveProfileDesk).toHaveBeenCalledTimes(1);
  store.dispose();
});

it('offers no manager action on an unbound return', async () => {
  const f = await check(false);
  expect(screen.queryByText('Manager badge')).toBeNull();
  expect(f.visit.approval()).toBeNull();
  f.store.dispose();
});

it('ignores an approval for an expired or replaced visit and keeps other reads out', async () => {
  const f = await check();
  const handle = f.visit.approval();
  expect(handle?.start()).toMatchObject({ kind: 'profile' });
  expect(handle?.start()).toBeNull();
  handle?.restore();
  expect(f.claims.held()).toBe(true);
  handle?.start();
  f.visit.invalidate();
  expect(handle?.approved(f.grant)).toBe(false);
  expect(handle?.details()).toBeNull();
  handle?.complete({ step: 'continue', continuation: 'stale' });
  expect(f.actCall).toHaveBeenCalledTimes(1);
  expect(f.claims.held()).toBe(false);
  f.store.dispose();
});

it('does not authorize the original automatic action after an approval expires', async () => {
  const f = await check();
  const handle = f.visit.approval();
  handle?.start();
  expect(handle?.approved(f.grant)).toBe(true);
  f.clock.advance(65_001);
  handle?.complete({ step: 'continue', continuation: 'stale' });
  expect(f.actCall).toHaveBeenCalledTimes(1);
  expect(f.visit.active()).toBe(false);
  f.store.dispose();
});
it('cancels the visit when the role loses badge approval', async () => {
  const f = await check();
  const user = userEvent.setup();
  const approval = f.visit.approval();
  await user.click(screen.getByRole('button', { name: 'Manager badge' }));
  await screen.findByText('West entrance');
  f.disable();
  expect(screen.queryByText('Manager badge')).toBeNull();
  expect(f.visit.active()).toBe(false);
  expect(f.claims.held()).toBe(false);
  expect(approval?.approved(f.grant)).toBe(false);
  expect(f.api.createProfileDeskChallenge).not.toHaveBeenCalled();
  expect(f.actCall).toHaveBeenCalledTimes(1);
  f.store.dispose();
});

it('retires an outstanding customer code if the device loses staff authorization', async () => {
  const f = await check();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Manager badge' }));
  await screen.findByText('West entrance');
  act(() => {
    f.claims.route({ method: 'camera', code: 'PBR1G-badge', format: 'qr' });
  });
  await screen.findByTestId('scan-keypad');
  for (const key of '587142') await user.click(await screen.findByRole('button', { name: key }));
  await screen.findByText('Scan the same pass');
  act(() => {
    f.claims.route({ method: 'camera', code: fixtureInput().code ?? '', format: 'qr' });
  });
  await user.click(await screen.findByRole('button', { name: 'Get customer confirmation' }));
  await screen.findByText('Customer code');
  f.disable();
  expect(f.api.cancelProfileDeskChallenge).toHaveBeenCalledWith({
    challengeId: 'request',
    idempotencyKey: expect.any(String),
  });
  expect(screen.queryByText('Customer code')).toBeNull();
  expect(f.api.openProfileDesk).not.toHaveBeenCalled();
  expect(f.actCall).toHaveBeenCalledTimes(1);
  f.store.dispose();
});
it.each(['different', 'card', 'reset', 'expired'] as const)(
  'ends a manager handoff without opening a case on a %s repeat presentation',
  async (scenario) => {
    const f = await check();
    const visit = f.visit.approval();
    visit?.start();
    expect(visit?.approved(f.grant)).toBe(true);
    expect(visit?.details()).toBeNull();
    const resumed = vi.fn();
    expect(visit?.confirmCode(resumed)).toBe(true);
    expect(visit?.confirmCode(resumed)).toBe(false);
    if (scenario === 'expired') f.clock.advance(65_001);
    act(() => {
      if (scenario === 'reset') f.claims.reset();
      else if (scenario === 'card') f.claims.route({ method: 'nfc', tag });
      else
        f.claims.route({
          method: 'camera',
          code: scenario === 'different' ? 'other-pass' : (fixtureInput().code ?? ''),
          format: 'qr',
        });
    });
    expect(resumed).not.toHaveBeenCalled();
    expect(f.claims.held()).toBe(false);
    expect(f.visit.active()).toBe(false);
    expect(f.api.openProfileDesk).not.toHaveBeenCalled();
    expect(f.actCall).toHaveBeenCalledTimes(1);
    f.store.dispose();
  },
);
