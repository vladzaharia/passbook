import { describe, expect, it } from 'vitest';
import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import { FIELD_KEYS, isFieldKey, SCAN_FIELDS } from '../../../shared/scan-field-orders.ts';
import { SCAN_SETTINGS_GROUPS } from '../../../shared/scan-settings-groups.ts';
import { CUSTOMER_GROUPS } from './customer-settings-groups.ts';

const groupKeys = [
  ...Object.values(SCAN_SETTINGS_GROUPS).flatMap((groups) => groups.map((g) => g.key)),
  ...CUSTOMER_GROUPS.map((g) => g.key),
];
const stored = FIELD_KEYS.flatMap((k) => SCAN_FIELDS[k].stored);
const covered = (path: string) => stored.some((s) => s === path || s.startsWith(`${path}.`));

describe('field registry coverage', () => {
  it('has an entry for every settings group key', () => {
    const missing = groupKeys.filter((k) => !isFieldKey(k));
    expect(missing, `add these to SCAN_FIELDS in scan-field-orders.ts: ${missing}`).toEqual([]);
  });

  it('covers every stored top-level settings key', () => {
    const shape = ScannerSettingsSchema.shape as Record<string, unknown>;
    const missing = Object.keys(shape).filter(
      (k) => !covered(k) && k !== 'checkIn' && k !== 'display',
    );
    expect(missing, `no registry entry owns: ${missing}`).toEqual([]);
  });

  it('covers the checkIn and display sub-keys', () => {
    for (const path of [
      'checkIn.mode',
      'checkIn.acceptedCodes',
      'display.arrangement',
      'display.customer',
    ]) {
      expect(covered(path), path).toBe(true);
    }
  });
});
