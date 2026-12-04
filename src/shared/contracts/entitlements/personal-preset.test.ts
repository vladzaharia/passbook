import { describe, expect, it } from 'vitest';
import { ENTITLEMENT_KEYS, presetValues } from '../entitlements.ts';

describe('personal preset', () => {
  it('differs from Admit One only where the plan says so', () => {
    const base = presetValues('starter');
    const personal = presetValues('personal');
    const diff = ENTITLEMENT_KEYS.filter(
      (k) => JSON.stringify(base[k]) !== JSON.stringify(personal[k]),
    );
    expect(diff).toEqual([
      'templates',
      'templates.uploads',
      'wallet.samsung',
      'passes.changesPerDay',
      'passes.live',
      'passes.issuedPerMonth',
      'email.perMonth',
      'messages.perDay',
      'scanning.devices',
      'scanning.staff',
      'nfc.tags',
      'members',
      'members.developers',
      'api.rateTier',
      'api.orgRate',
      'api.keys',
      'bundles',
      'ai.credits',
    ]);
    expect(personal['passes.changesPerDay']).toBe(8);
    expect(personal['messages.perDay']).toBe(10);
    expect(personal['api.rateTier']).toBe('t600');
    expect(personal['api.orgRate']).toBe('t1200');
    expect(personal['passes.live']).toBe(1000);
    expect(personal['passes.issuedPerMonth']).toBe(500);
    expect(personal['email.perMonth']).toBe(500);
    expect(personal['templates.uploads']).toBe(1);
    expect(personal.members).toBe(1);
    expect(personal['members.developers']).toBe(0);
    expect(personal['scanning.devices']).toBe(2);
    expect(personal['ai.credits']).toBe(200);
    expect(personal['brand.mark']).toBe('quiet');
    for (const k of [
      'domains',
      'identity.own',
      'roles.advanced',
      'api.ipAllow',
      'audit.export',
      'reports.full',
      'scanning.desk',
    ] as const)
      expect(personal[k], k).toBe(0);
  });
});
