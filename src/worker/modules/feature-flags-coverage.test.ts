/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { ENTITLEMENT_KEYS, entitlementDef } from '../../shared/contracts/entitlements.ts';

const sources = import.meta.glob<string>(
  [
    '../**/*.ts',
    '../../shared/channels.ts',
    '!../**/*.test.ts',
    '!../**/*-test-*.ts',
    '!../platform/feature-guard.ts',
  ],
  { eager: true, query: '?raw', import: 'default' },
);

/**
 * Keys with no gate yet. `nfc.wallet` is only a plan row: `manifest.nfc.enabled` (passkit/template/scan-nfc.ts)
 * is never checked against it, and gating a live release would refuse the starters that enable NFC.
 */
const UNGATED = new Set<string>(['nfc.wallet']);

describe('every flag and level of the registry is enforced', () => {
  const keys = ENTITLEMENT_KEYS.filter((k) => ['flag', 'level'].includes(entitlementDef(k).kind));

  it.each(keys.filter((k) => !UNGATED.has(k)))('%s names its enforcement site', (key) => {
    // A route's `feature:` rule, a service gate (`entitled`, `entitledIn`, `isEntitled`, `requireEntitled`), a
    // `{ key }` need or channel feature, a `v.key = '<key>'` plan condition, or a read of the org's value.
    const q = `'${key}'`;
    const call = new RegExp(
      `feature:\\s*(\\{\\s*key:\\s*)?${q}|(?:entitled|entitledIn|isEntitled|requireEntitled)\\([^;]{0,80}${q}|\\bkey:\\s*${q}|\\bkey = ${q}|\\[${q}\\]`,
    );
    const sites = Object.entries(sources)
      .filter(([, text]) => call.test(text))
      .map(([file]) => file);
    expect(sites, `no module enforces '${key}'`).not.toEqual([]);
  });

  it('only a real flag or level is left ungated', () => {
    expect([...UNGATED].every((k) => keys.includes(k as (typeof keys)[number]))).toBe(true);
  });
});
