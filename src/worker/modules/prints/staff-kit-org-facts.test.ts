import { describe, expect, it } from 'vitest';
import { approvalModeOf, withOrgSignals } from './staff-kit-org-facts.ts';

const org = (o: Partial<Parameters<typeof approvalModeOf>[0]> = {}) => ({
  badges: false,
  approvalPin: 'shared' as const,
  ...o,
});

describe('approvalModeOf', () => {
  it('is pin by default', () => expect(approvalModeOf(org(), false)).toBe('pin'));
  it('is pin when the PIN is always asked', () =>
    expect(approvalModeOf(org({ approvalPin: 'always' }), false)).toBe('pin'));
  it('is remote when the session allows remote approvals', () =>
    expect(approvalModeOf(org(), true)).toBe('remote'));
  it('is remote when the org asks for no PIN', () =>
    expect(approvalModeOf(org({ approvalPin: 'never' }), false)).toBe('remote'));
  it('is badge when badge sign-in is on', () =>
    expect(approvalModeOf(org({ badges: true }), false)).toBe('badge'));
  it('prefers badge over remote and PIN never', () =>
    expect(approvalModeOf(org({ badges: true, approvalPin: 'never' }), true)).toBe('badge'));
});

describe('withOrgSignals LiveCode', () => {
  const base = { badges: false, acceptedCodes: undefined };
  it('keeps livecode_in_use when live codes are accepted', () =>
    expect(withOrgSignals(new Set(['livecode_in_use']), base).has('livecode_in_use')).toBe(true));
  it('drops it when the session does not accept live codes', () =>
    expect(
      withOrgSignals(new Set(['livecode_in_use']), base, ['typed']).has('livecode_in_use'),
    ).toBe(false));
  it('drops it when the org default excludes live codes', () =>
    expect(
      withOrgSignals(new Set(['livecode_in_use']), { ...base, acceptedCodes: ['print'] }).has(
        'livecode_in_use',
      ),
    ).toBe(false));
});
