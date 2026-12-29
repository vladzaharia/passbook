import { vi } from 'vitest';
import { ScanApiError } from '../api/scan-api.ts';
import { BadgePinRequired } from '../api/scan-api-badge.ts';
import { createKioskController } from './controller.ts';
import { CONFIG, T0 } from './fixtures.test-support.ts';
import type { KioskManagerPort, ManagerCase } from './manager-port.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

export const current: ManagerCase = {
  caseId: 'case',
  revision: 1,
  presentationId: 'presentation',
  expiresAt: T0 + 90000,
  choices: ['card', 'reset'],
};
export const tag = {
  uid: '04aabbccddee01',
  source: 'webnfc' as const,
  tech: 'unknown' as const,
  ndef: { type: 'U' as const, value: 'https://example.test/tag' },
};
export const now = T0 + 60000;
export const attemptId = '01900000-0000-7000-8000-000000000002';
export function setup(enabled = true, readerReady = true, mode: 'live' | 'test' = 'test') {
  const clock = fakeClock(T0);
  const server = fakeKioskServer({});
  const staffBadge = vi
    .fn<typeof server.api.staffBadge>()
    .mockRejectedValue(new BadgePinRequired('badge', T0 + 30000));
  const staffBadgePin = vi
    .fn<typeof server.api.staffBadgePin>()
    .mockResolvedValue({ staff: { name: 'Dana', role: 'manager' }, expiresAt: now });
  const manager = {
    challenge: vi
      .fn<KioskManagerPort['challenge']>()
      .mockResolvedValue({ challengeId: 'handoff', locator: 'A'.repeat(43), expiresAt: now }),
    arm: vi.fn<KioskManagerPort['arm']>().mockResolvedValue(undefined),
    cancelChallenge: vi.fn<KioskManagerPort['cancelChallenge']>().mockResolvedValue(undefined),
    reserve: vi
      .fn<KioskManagerPort['reserve']>()
      .mockImplementation(async ({ idempotencyKey }) => ({
        reference: 'opaque',
        expiresAt: now,
        actionId: 'entry',
        idempotencyKey,
      })),
    open: vi.fn<KioskManagerPort['open']>().mockResolvedValue(current),
    resolve: vi.fn<KioskManagerPort['resolve']>().mockResolvedValue({ step: 'reopen' }),
    admit: vi
      .fn<KioskManagerPort['admit']>()
      .mockResolvedValue({ screen: 'welcome', card: { band: 'in' } }),
    card: {
      arm: vi.fn<NonNullable<KioskManagerPort['card']>['arm']>().mockResolvedValue(undefined),
      reserve: vi
        .fn<NonNullable<KioskManagerPort['card']>['reserve']>()
        .mockImplementation(async ({ idempotencyKey }) => ({
          reference: 'second',
          expiresAt: now,
          actionId: 'entry',
          idempotencyKey,
        })),
      preview: vi.fn<NonNullable<KioskManagerPort['card']>['preview']>().mockResolvedValue({
        caseId: 'case',
        revision: 1,
        presentation: 'review',
        recipient: 'Arc',
        purpose: 'day_pass_eligibility',
        hint: '4821',
        outputs: ['full_name'],
        expiresAt: now,
      }),
      save: vi
        .fn<NonNullable<KioskManagerPort['card']>['save']>()
        .mockResolvedValue({ step: 'continue', continuation: 'continuation' }),
      view: vi.fn<NonNullable<KioskManagerPort['card']>['view']>(),
      outcome: vi.fn<NonNullable<KioskManagerPort['card']>['outcome']>(),
    },
    cancel: vi.fn<KioskManagerPort['cancel']>().mockResolvedValue(undefined),
  };
  const api = {
    ...server.api,
    staffBadge,
    staffBadgePin,
    scan: vi.fn<typeof server.api.scan>().mockRejectedValue(
      new ScanApiError({
        status: 409,
        code: 'PROFILE_REVIEW_REQUIRED',
        detail: 'Review required',
      }),
    ),
    profilePreflight: vi
      .fn<typeof server.api.profilePreflight>()
      .mockResolvedValue({ step: 'desk', attemptId }),
  };
  const controller = createKioskController({
    api,
    clock,
    scannerId: 'test',
    ...(enabled ? { manager, managerReaderReady: () => readerReady } : {}),
  });
  controller.dispatch({
    type: 'config',
    config: { ...CONFIG, mode, nfcReader: { ...CONFIG.nfcReader, use: true } },
  });
  const open = async (help = false) => {
    controller.read('guest', 'camera');
    await clock.advance(0);
    if (help) controller.dispatch({ type: 'open', to: 'help' });
    controller.dispatch({ type: 'open', to: 'staff' });
    controller.read('badge', 'hid');
    await clock.advance(0);
  };
  const pin = async (confirm = true) => {
    controller.dispatch({ type: 'staffPin', pin: '482193' });
    await clock.advance(0);
    if (confirm) await ready();
  };
  const ready = async () => {
    controller.dispatch({ type: 'managerReady', epoch: controller.getState().epoch });
    await clock.advance(0);
  };
  const tap = async () => {
    await clock.advance(0);
    controller.dispatch({ type: 'managerTap', epoch: controller.getState().epoch, tag });
    await clock.advance(0);
  };
  return {
    controller,
    clock,
    manager,
    staffBadge,
    staffBadgePin,
    server,
    open,
    pin,
    ready,
    tap,
    api,
  };
}
