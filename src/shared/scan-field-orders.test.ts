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
      const f: { order?: readonly unknown[]; intersect?: true; min?: true } = SCAN_FIELDS[k];
      expect(f.order !== undefined || f.intersect === true || f.min === true, k).toBe(true);
    }
  });

  it('gives each exposure field an order, most exposed first', () => {
    for (const k of FIELD_KEYS.filter((k) => fieldClass(k) === 'exposure')) {
      const f: { order?: readonly unknown[] } = SCAN_FIELDS[k];
      expect(f.order?.length, k).toBeGreaterThan(1);
    }
    expect(strictestOf('lookup', [true, false])).toBe(false);
    expect(strictestOf('identify', ['default', 'allowed'])).toBe('allowed');
    expect(strictestOf('monitorAudience', ['public', 'staff'])).toBe('public');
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

  it('intersects accepted codes and tag types instead of ordering them', () => {
    expect(SCAN_FIELDS.acceptedCodes.intersect).toBe(true);
    expect(SCAN_FIELDS.tagTypes.intersect).toBe(true);
  });

  it('orders approvals and the tag policy', () => {
    expect(strictestOf('approvals', ['managers', 'desk'])).toBe('managers');
    expect(strictestOf('tagAssign', ['desk', 'never', 'manager'])).toBe('never');
    expect(strictestOf('tagAssignAll', ['manager', 'desk'])).toBe('manager');
    expect(strictestOf('tagConfirmBasic', ['none', 'manager', 'staff'])).toBe('manager');
    expect(strictestOf('tagRecordAge', [120, 30, undefined])).toBe(30);
    expect(strictestOf('tagRecordAge', [480, 'soon'])).toBe(30);
    expect(strictestOf('tagRecordAge', [480, null])).toBe(30);
    expect(strictestOf('badgeIn', [false, true])).toBe(true);
  });

  it('splits the tag capability from its policy', () => {
    expect(fieldClass('tags')).toBe('capability');
    expect(SCAN_FIELDS.tags.stored).toEqual([]);
    expect(fieldClass('tagAssign')).toBe('security');
  });

  it('marks re-entry and the window as door-only, and sign-in as org-loosened', () => {
    const doorOnly = FIELD_KEYS.filter((k) => 'doorOnly' in SCAN_FIELDS[k]);
    expect(doorOnly.sort()).toEqual(['admission', 'dailyAmount', 'validity']);
    expect(SCAN_FIELDS.staffSignIn.loosenAt).toBe('org');
  });

  it('replaces a whole group on a session override', () => {
    expect(SCAN_FIELDS.validity.replacesGroup).toBe(true);
    expect(SCAN_FIELDS.flow.replacesGroup).toBe(false);
  });
});
