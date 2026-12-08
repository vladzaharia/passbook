import { describe, expect, it } from 'vitest';
import { CUSTOMER_GROUPS } from '../worker/modules/scan/customer-settings-groups.ts';
import { ScannerSettingsSchema } from './contracts/scan.ts';
import {
  atLeastAsStrict,
  FIELD_CLASSES,
  FIELD_KEYS,
  fieldClass,
  isFieldKey,
  SCAN_FIELDS,
  strictestOf,
} from './scan-field-orders.ts';
import { SCAN_SETTINGS_GROUPS } from './scan-settings-groups.ts';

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

describe('field classes', () => {
  it('uses every class', () => {
    for (const cls of FIELD_CLASSES) {
      expect(
        FIELD_KEYS.some((k) => fieldClass(k) === cls),
        cls,
      ).toBe(true);
    }
  });

  it('gives each security field an order or an intersection', () => {
    for (const k of FIELD_KEYS.filter((k) => fieldClass(k) === 'security')) {
      const f: { order?: readonly unknown[]; intersect?: true } = SCAN_FIELDS[k];
      expect(f.order !== undefined || f.intersect === true, k).toBe(true);
    }
  });

  it('gives only capability fields an off value', () => {
    for (const k of FIELD_KEYS) {
      expect('off' in SCAN_FIELDS[k] && fieldClass(k) !== 'capability', k).toBe(false);
    }
  });
});

describe('security order', () => {
  it('takes the strictest value across levels', () => {
    expect(strictestOf('letInAgain', ['anyone', 'never', 'manager'])).toBe('never');
    expect(strictestOf('signInRole', ['desk', 'door'])).toBe('door');
    expect(strictestOf('staffSignIn', [false, true, false])).toBe(true);
    expect(strictestOf('offline', [true, false])).toBe(false);
    expect(strictestOf('whenOffline', ['decide', 'stop', 'list'])).toBe('stop');
  });

  it('compares values', () => {
    expect(atLeastAsStrict('letInAgain', 'manager', 'anyone')).toBe(true);
    expect(atLeastAsStrict('letInAgain', 'anyone', 'manager')).toBe(false);
    expect(atLeastAsStrict('letInAgain', 'never', 'never')).toBe(true);
  });

  it('intersects accepted codes instead of ordering them', () => {
    expect(SCAN_FIELDS.acceptedCodes.intersect).toBe(true);
  });

  it('replaces a whole group on a session override', () => {
    expect(SCAN_FIELDS.validity.replacesGroup).toBe(true);
    expect(SCAN_FIELDS.flow.replacesGroup).toBe(false);
  });
});
