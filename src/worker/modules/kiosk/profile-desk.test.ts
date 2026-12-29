import { expect, it } from 'vitest';
import { kioskDeskScenario, runKioskDeskFixture } from './profile-desk-test-fixtures.ts';

it.each(['skip', 'save', 'view', 'anonymous'] as const)(
  'binds a kiosk %s to the beneficiary and fresh assigned presentation',
  async (kind) => {
    const result = await kioskDeskScenario(kind);
    expect(result.continuation).toBeTruthy();
  },
);

it.each(['too_early', 'card_stale', 'basic_stale', 'wrong_role', 'paused', 'expired'] as const)(
  'refuses the kiosk %s case',
  async (kind) => {
    await runKioskDeskFixture(kind);
  },
);
it.each([
  'reset',
  'anonymous_reset',
  'reset_stale_origin',
  'reset_stale_target',
  'reset_early',
  'reset_stale_kiosk',
  'reset_expired',
  'reset_views_off',
] as const)('bounds the kiosk %s review to the approved case and Staff reader', async (kind) => {
  await runKioskDeskFixture(kind);
});
