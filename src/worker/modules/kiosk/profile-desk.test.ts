import { expect, it } from 'vitest';
import { kioskDeskScenario, runKioskDeskFixture } from './profile-desk-test-fixtures.ts';

it.each(['skip', 'save', 'view', 'anonymous'] as const)(
  'binds a kiosk %s to the beneficiary and fresh assigned presentation',
  async (kind) => {
    const result = await kioskDeskScenario(kind);
    expect(result.continuation).toBeTruthy();
  },
);

it.each(['too_early', 'card_stale', 'wrong_role', 'paused', 'expired', 'reset'] as const)(
  'refuses the kiosk %s case',
  async (kind) => {
    await runKioskDeskFixture(kind);
  },
);
