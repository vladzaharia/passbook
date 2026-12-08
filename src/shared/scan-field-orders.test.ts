import { describe, expect, it } from 'vitest';
import {
  atLeastAsStrict,
  FIELD_CLASSES,
  FIELD_KEYS,
  fieldClass,
  SCAN_FIELDS,
  strictestOf,
} from './scan-field-orders.ts';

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
