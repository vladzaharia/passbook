import { describe, expect, it } from 'vitest';
import type {
  AssuranceFactor,
  AssuranceLevel,
  PinKind,
} from '../../../shared/contracts/assurance.ts';
import {
  type BadgeLevelPolicy,
  checkLevel,
  credentialLevel,
  minimumFor,
  pinNeeded,
  scanCredentialOf,
} from './badge-level.ts';

const policy = (
  enabled: boolean,
  levels: Partial<BadgeLevelPolicy['levels']> = {},
): BadgeLevelPolicy => ({
  enabled,
  levels: { signIn: 'medium', approve: 'medium', access: 'low', ...levels },
});
const ON = policy(true);
const OFF = policy(false);

// The whole ladder (D6 and the 2026-12-01 table): factor, PIN, badges on, badges off.
const LADDER: [AssuranceFactor, PinKind, AssuranceLevel, AssuranceLevel][] = [
  ['static', 'none', 'low', 'low'],
  ['printed', 'none', 'low', 'low'],
  ['basic-nfc', 'none', 'low', 'low'],
  ['rolling', 'none', 'medium', 'medium'],
  ['secure-nfc', 'none', 'medium', 'medium'],
  ['static', 'personal', 'high', 'low'],
  ['printed', 'personal', 'high', 'low'],
  ['basic-nfc', 'personal', 'high', 'low'],
  ['rolling', 'personal', 'high', 'medium'],
  ['secure-nfc', 'personal', 'high', 'medium'],
  // The max rule: a badge with the staff PIN is max(badge, staff PIN), never High while badges are on.
  ['static', 'staff', 'medium', 'low'],
  ['printed', 'staff', 'medium', 'low'],
  ['basic-nfc', 'staff', 'medium', 'low'],
  ['rolling', 'staff', 'medium', 'medium'],
  ['secure-nfc', 'staff', 'medium', 'medium'],
  // The staff PIN alone: Medium while badges are on, High while no badges are configured.
  ['staff-pin', 'none', 'medium', 'high'],
  // Polaris ID without a passkey.
  ['polaris', 'none', 'high', 'high'],
];

describe('credentialLevel', () => {
  it.each(LADDER)(
    '%s + %s PIN is %s with badges on, %s with badges off',
    (factor, pin, on, off) => {
      expect(credentialLevel({ factor, pin }, ON)).toBe(on);
      expect(credentialLevel({ factor, pin }, OFF)).toBe(off);
    },
  );

  it('gives Polaris ID Top only with a passkey, on or off', () => {
    expect(credentialLevel({ factor: 'polaris', pin: 'none', passkey: true }, ON)).toBe('top');
    expect(credentialLevel({ factor: 'polaris', pin: 'none', passkey: true }, OFF)).toBe('top');
    expect(credentialLevel({ factor: 'polaris', pin: 'none', passkey: false }, ON)).toBe('high');
  });

  it('never guesses a level for an unknown factor', () => {
    expect(() =>
      credentialLevel({ factor: 'portal' as AssuranceFactor, pin: 'none' }, ON),
    ).toThrow();
  });
});

describe('scanCredentialOf', () => {
  it('shows the verified factor, the PIN that followed and the level', () => {
    expect(scanCredentialOf({ factor: 'rolling', pin: 'personal' }, ON)).toEqual({
      factor: 'rolling',
      pin: 'personal',
      level: 'high',
    });
    expect(scanCredentialOf({ factor: 'static', pin: 'none' }, ON)).toEqual({
      factor: 'static',
      pin: null,
      level: 'low',
    });
  });
});

describe('minimums', () => {
  const p = policy(true, { signIn: 'low', approve: 'high', access: 'medium' });

  it.each([
    ['signIn', 'low'],
    ['approve', 'high'],
    ['networkedApprove', 'high'],
    ['access', 'medium'],
  ] as const)('%s reads %s from the policy', (action, level) => {
    expect(minimumFor(action, p)).toBe(level);
  });

  it('a session setup raises the minimum and never lowers it', () => {
    expect(minimumFor('signIn', p, 'high')).toBe('high');
    expect(minimumFor('approve', p, 'low')).toBe('high');
  });

  it('checkLevel names both levels on a miss', () => {
    expect(checkLevel({ factor: 'static', pin: 'none' }, 'signIn', ON)).toEqual({
      ok: false,
      required: 'medium',
      have: 'low',
    });
    expect(checkLevel({ factor: 'secure-nfc', pin: 'none' }, 'signIn', ON)).toEqual({
      ok: true,
      level: 'medium',
    });
  });

  it('the staff PIN alone meets approve: high only while badges are off', () => {
    const high = { approve: 'high' as const };
    expect(checkLevel({ factor: 'staff-pin', pin: 'none' }, 'approve', policy(true, high)).ok).toBe(
      false,
    );
    expect(
      checkLevel({ factor: 'staff-pin', pin: 'none' }, 'approve', policy(false, high)).ok,
    ).toBe(true);
  });
});

describe('pinNeeded', () => {
  it.each([
    ['static', 'medium', 'personal'],
    ['static', 'low', 'none'],
    ['rolling', 'medium', 'none'],
    ['secure-nfc', 'high', 'personal'],
    ['basic-nfc', 'high', 'personal'],
    ['rolling', 'top', null],
  ] as const)('%s at a %s sign-in minimum needs %s', (factor, signIn, need) => {
    expect(pinNeeded(factor, 'signIn', policy(true, { signIn }), true)).toBe(need);
  });

  it('never asks for a personal PIN the person has not set', () => {
    expect(pinNeeded('static', 'signIn', policy(true, { signIn: 'medium' }), false)).toBeNull();
    expect(pinNeeded('static', 'signIn', policy(true, { signIn: 'low' }), false)).toBe('none');
  });

  it('asks nothing of a badge while badges are off', () => {
    expect(pinNeeded('rolling', 'signIn', OFF, true)).toBeNull();
  });
});
