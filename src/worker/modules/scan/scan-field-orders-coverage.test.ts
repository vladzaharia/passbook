import { describe, expect, it } from 'vitest';
import { ScannerTagsSettingsSchema } from '../../../shared/contracts/nfc-tags.ts';
import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import { BadgePolicySchema } from '../../../shared/contracts/scan-badges.ts';
import { ScanningSessionSettingsAutoWriteSchema } from '../../../shared/contracts/scanning-sessions-doors.ts';
import { SCAN_DERIVE } from '../../../shared/scan-derive.ts';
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
    // `inputs.<key>` rows are I2's; I1 adds the stored shape only.
    const missing = Object.keys(shape).filter(
      (k) => !covered(k) && k !== 'checkIn' && k !== 'display' && k !== 'inputs',
    );
    expect(missing, `no registry entry owns: ${missing}`).toEqual([]);
  });

  it('claims every checkIn and display sub-key', () => {
    const shapeOf = (key: 'checkIn' | 'display') => {
      let t: unknown = (ScannerSettingsSchema.shape as Record<string, unknown>)[key];
      while (t && typeof t === 'object' && 'unwrap' in t) t = (t as { unwrap(): unknown }).unwrap();
      return (t as { shape: Record<string, unknown> }).shape;
    };
    const paths = [
      ...Object.keys(shapeOf('checkIn')).map((k) => `checkIn.${k}`),
      ...Object.keys(shapeOf('display')).map((k) => `display.${k}`),
    ];
    const missing = paths.filter((p) => !covered(p));
    expect(missing, `no registry entry owns: ${missing}`).toEqual([]);
  });

  it('claims every tag policy key', () => {
    const missing = Object.keys(ScannerTagsSettingsSchema.shape)
      .map((k) => `tags.${k}`)
      .filter((p) => !covered(p));
    expect(missing, `no registry entry owns: ${missing}`).toEqual([]);
  });

  it('claims the BadgeIn org switch', () => {
    expect(covered('scan.badges.enabled')).toBe(true);
    expect(Object.keys(BadgePolicySchema.shape)).toContain('enabled');
  });

  it('has a derive row for every field a write accepts as auto', () => {
    const autoKeys = Object.keys(ScanningSessionSettingsAutoWriteSchema.shape).filter((k) =>
      [
        'camera',
        'reader',
        'nfc',
        'typed',
        'lookup',
        'showPhoto',
        'staffSignIn',
        'greenlight',
        'help',
      ].includes(k),
    );
    const owned = autoKeys.filter((k) => FIELD_KEYS.some((f) => SCAN_FIELDS[f].stored.includes(k)));
    expect(owned).toEqual(autoKeys);
    for (const f of FIELD_KEYS) expect(SCAN_DERIVE[f], f).toBeTypeOf('function');
  });

  it('holds door-only fields to the session level', () => {
    const specs = Object.values(SCAN_SETTINGS_GROUPS).flat();
    const doorOnly = FIELD_KEYS.filter((k) => 'doorOnly' in SCAN_FIELDS[k]);
    expect(doorOnly.length).toBeGreaterThan(0);
    for (const key of doorOnly) {
      const found = specs.filter((g) => g.key === key);
      expect(found.length, key).toBeGreaterThan(0);
      for (const g of found) expect(g.levels, key).toEqual(['session']);
    }
  });
});
