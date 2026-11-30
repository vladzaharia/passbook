import { describe, expect, it } from 'vitest';
import { grant } from './authority.ts';
import { entitled } from './authority-entitled.ts';
import { refusal } from './authority-ext-fixtures.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { run } from './db.ts';

// Kiosk scan keys (billing E15): refused below the including plan in Live, allowed in Test.
const CASES: [string, 'scanning.selfCheckIn' | 'scanning.kioskWalkIn', string, boolean][] = [
  ['self check-in on Admit One', 'scanning.selfCheckIn', 'starter', false],
  ['self check-in on Season Pass', 'scanning.selfCheckIn', 'standard', true],
  ['walk-in on Season Pass', 'scanning.kioskWalkIn', 'standard', false],
  ['walk-in on Backstage', 'scanning.kioskWalkIn', 'business', true],
];

describe('kiosk keys by plan', () => {
  it.each(CASES)('%s: Live allowed=%s, Test always', async (name, key, preset, live) => {
    const { s, route, member } = await setupGrant(`kiosk-${name.replaceAll(' ', '-')}`);
    await run(s.f.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [
      preset,
      s.org.id,
    ]);
    const commit = (mode: 'live' | 'test') =>
      refusal(
        grant(route, {
          purpose: 'org_mode.test.entitled',
          principal: member({ mode }),
          checks: [entitled(key, undefined, { testWaived: true })],
        }).commit(),
      );
    const e = await commit('live');
    if (live) expect(e).toBeNull();
    else expect(e?.code).toBe('FEATURE_NOT_INCLUDED');
    expect(await commit('test')).toBeNull();
  });
});
