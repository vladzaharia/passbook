import { EmailSchema, type Mode } from '../../../shared/contracts/common.ts';
import {
  BirthDateSchema,
  FullNameSchema,
  PostalAddressSchema,
} from '../../../shared/contracts/person-details.ts';

export interface CivilDatePolicy {
  ruleId: string;
  version: number;
  timeZone: string;
  jurisdiction: string;
}
export type ScalarOutput =
  | 'age'
  | 'age_range'
  | 'age_threshold'
  | 'birth_date'
  | 'address'
  | 'city'
  | 'email'
  | 'full_name';

// Demonstration policy only. Live age calculations need an approved jurisdiction and version.
export const TEST_CIVIL: CivilDatePolicy = {
  ruleId: 'civil',
  version: 1,
  timeZone: 'America/Los_Angeles',
  jurisdiction: 'US-WA',
};
function resolveRule(policy: CivilDatePolicy | undefined, mode: Mode) {
  if (
    !policy ||
    mode !== 'test' ||
    policy.ruleId !== TEST_CIVIL.ruleId ||
    policy.version !== TEST_CIVIL.version ||
    policy.timeZone !== TEST_CIVIL.timeZone ||
    policy.jurisdiction !== TEST_CIVIL.jurisdiction
  )
    return null;
  return { zone: TEST_CIVIL.timeZone, leapBirthday: '03-01' };
}
function dateAt(now: number, zone: string) {
  const format = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: zone,
    calendar: 'gregory',
  });
  const parts = format.formatToParts(now);
  const component = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${component('year')}-${component('month')}-${component('day')}`;
}
function completedYears(birthDate: string, day: string, leapBirthday: string) {
  if (birthDate > day) return null;
  const year = Number(day.slice(0, 4));
  const years = year - Number(birthDate.slice(0, 4));
  const anniversary = birthDate.slice(5);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const at = anniversary === '02-29' && !leap ? leapBirthday : anniversary;
  return years - (day.slice(5) < at ? 1 : 0);
}
function ageBand(age: number) {
  if (age < 18) return 'under_18';
  if (age < 25) return '18_24';
  if (age < 35) return '25_34';
  if (age < 45) return '35_44';
  if (age < 55) return '45_54';
  if (age < 65) return '55_64';
  return '65_plus';
}

interface ClaimInput {
  output: ScalarOutput;
  value: unknown;
  mode: Mode;
  now: number;
  datePolicy?: CivilDatePolicy | undefined;
  ageThreshold?: number | undefined;
  necessity?: string | undefined;
  assurance: 'self' | 'endpoint' | 'verified';
  required: 'self' | 'endpoint' | 'verified';
  verifiedUntil?: number | null | undefined;
  disputed?: boolean | undefined;
}

// Only the scoped read service may supply a previously authorized value.
// A negative threshold and an unavailable output both withhold the claim.
export function projectDetail(input: ClaimInput) {
  const { value, output, now, assurance, required } = input;
  if (!Number.isSafeInteger(now) || now < 0 || value == null || input.disputed) return null;
  if (required !== 'self' && required !== assurance) return null;
  if (assurance === 'verified' && (!input.verifiedUntil || input.verifiedUntil <= now)) return null;
  if (output === 'full_name') return FullNameSchema.parse(value);
  if (output === 'email') return assurance === 'endpoint' ? EmailSchema.parse(value) : null;
  if (output === 'address' || output === 'city') {
    const address = PostalAddressSchema.parse(value);
    return output === 'city' ? address.city : address;
  }
  const date = BirthDateSchema.parse(value);
  if (output === 'birth_date') return input.necessity?.trim() ? date : null;
  const rule = resolveRule(input.datePolicy, input.mode);
  if (!rule) return null;
  const age = completedYears(date, dateAt(now, rule.zone), rule.leapBirthday);
  if (age === null) return null;
  if (output === 'age') return age;
  if (output === 'age_range') return ageBand(age);
  const threshold = input.ageThreshold;
  return threshold !== undefined &&
    Number.isInteger(threshold) &&
    threshold >= 0 &&
    threshold <= 120 &&
    age >= threshold
    ? true
    : null;
}
