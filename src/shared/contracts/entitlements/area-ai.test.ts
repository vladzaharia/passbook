import { expect, it } from 'vitest';
import { ENTITLEMENT_LABEL } from '../../copy/entitlements.ts';
import { entitlementDef } from './registry.ts';
import { isTestWaivable } from './test-waivable.ts';

it('ai.credits is a finite limit on every plan column, in registry order', () => {
  const def = entitlementDef('ai.credits');
  expect(def.kind).toBe('limit');
  expect(def.presets).toEqual({
    trial: 40,
    starter: 150,
    standard: 400,
    business: 1000,
    premium: 2000,
    enterprise: 3000,
    legacy: 1000,
    developer: 100,
    personal: 200,
  });
  for (const v of Object.values(def.presets)) expect(v).not.toBeNull();
  expect(ENTITLEMENT_LABEL['ai.credits']).toBe('Assistant credits');
});

it('ai.credits is not test-waivable', () => {
  expect(isTestWaivable('ai.credits')).toBe(false);
});
