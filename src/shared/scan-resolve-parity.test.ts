import { describe, expect, it } from 'vitest';
import { acceptedCodesFor } from './accepted-codes.ts';
import { OrgSettingsSchema, PlatformSettingsSchema } from './contracts/settings.ts';
import { BASELINE_INPUT, deriveField } from './scan-derive.ts';
import { type FieldKey, SCAN_FIELDS } from './scan-field-orders.ts';
import { resolve, STORED_ONLY } from './scan-resolve.ts';

// The org, template and facts layers are not passed on the live path yet (P1-e); these blocks hold
// the resolver to today's readers wherever today has one and the rules agree.

const ORG_FIELDS: FieldKey[] = ['noteSuggestions', 'lookupLimit', 'undoWindow', 'badgeIn'];
const ORG_VALUES: Record<string, unknown[]> = {
  'scan.noteSuggestions': [[], ['VIP', 'Wristband']],
  'scan.lookupsPerHour': [20, 200, 2000],
  'scan.undoWindowMinutes': [1, 10, 60],
  'scan.badges.enabled': [true, false],
};

describe('org layer parity with the org settings reader', () => {
  it('reads each org scan.* value as the org settings schema does', () => {
    let cases = 0;
    for (const key of ORG_FIELDS) {
      const path = SCAN_FIELDS[key].stored[0] as string;
      // The undo window and the lookup limit are platform settings today, read through the same flat key.
      const shape: Record<string, { parse: (v: unknown) => unknown }> = {
        ...PlatformSettingsSchema.shape,
        ...OrgSettingsSchema.shape,
      };
      for (const v of ORG_VALUES[path] ?? []) {
        const today = shape[path]?.parse(v);
        expect(resolve({ org: { [path]: v } }, STORED_ONLY)[key], path).toEqual({
          value: today,
          source: 'org',
        });
        cases++;
      }
    }
    expect(cases).toBe(10);
  });
});

const LISTS: unknown[] = [
  undefined,
  [],
  ['live'],
  ['live', 'typed'],
  ['typed', 'print'],
  ['live', 'secure-nfc', 'basic-nfc', 'typed', 'print'],
  'live',
];
const sorted = (v: unknown) => [...((v as string[] | undefined) ?? [])].sort();

describe('accepted codes parity with acceptedCodesFor where the rules agree', () => {
  it('matches a template side and a door side, with no org', () => {
    let cases = 0;
    const templates = LISTS.filter((l) => l === undefined || Array.isArray(l)) as (
      | unknown[]
      | undefined
    )[];
    for (const template of templates)
      for (const scanner of LISTS) {
        if (template === undefined && scanner === undefined) continue;
        const r = resolve(
          {
            session: scanner === undefined ? {} : { checkIn: { acceptedCodes: scanner } },
            ...(template === undefined ? {} : { template: { acceptedCodes: template } }),
          },
          STORED_ONLY,
        );
        // A non-array stored list refuses everything on both rules.
        const today = acceptedCodesFor({ template: template as never, scanner: scanner as never });
        expect(sorted(r.acceptedCodes.value), `${template} / ${scanner}`).toEqual(
          sorted(today.kinds),
        );
        cases++;
      }
    expect(cases).toBe(templates.length * LISTS.length - 1);
  });

  it('matches the org alone', () => {
    for (const org of LISTS.filter((l) => l !== undefined)) {
      const r = resolve({ org: { 'scan.acceptedCodes': org } }, STORED_ONLY);
      expect(sorted(r.acceptedCodes.value)).toEqual(
        sorted(acceptedCodesFor({ org: org as never }).kinds),
      );
    }
  });
});

describe('device facts parity with the derive table', () => {
  // No live reader applies the bound-manager exemption yet; the derive row is its intended rule.
  it('agrees with the staffSignIn row on the bound-manager exemption and the org force', () => {
    const boundManager = true;
    for (const orgForcesSignIn of [true, false]) {
      const derived = deriveField('staffSignIn', {
        ...BASELINE_INPUT,
        door: { ...BASELINE_INPUT.door, boundManager },
        orgForcesSignIn,
      });
      const r = resolve(
        {
          session: { staffSignIn: true },
          ...(orgForcesSignIn ? { org: { staffSignIn: true } } : {}),
          facts: { boundManager },
        },
        STORED_ONLY,
      );
      expect(r.staffSignIn.value, `org forces: ${orgForcesSignIn}`).toBe(derived.value);
      expect(r.staffSignIn.value).toBe(orgForcesSignIn);
    }
  });
});
