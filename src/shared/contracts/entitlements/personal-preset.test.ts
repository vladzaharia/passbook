import { describe, expect, it } from 'vitest';
import { ENTITLEMENT_KEYS, presetValues } from '../entitlements.ts';

describe('personal preset', () => {
  it('differs from Admit One only where the plan says so', () => {
    const base = presetValues('starter');
    const personal = presetValues('personal');
    const diff = ENTITLEMENT_KEYS.filter(
      (k) => JSON.stringify(base[k]) !== JSON.stringify(personal[k]),
    );
    expect(diff.length).toBeGreaterThan(0);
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
