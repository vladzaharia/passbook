import { describe, expect, it } from 'vitest';
import { presetValues } from '@/shared/contracts/entitlements.ts';
import { entitlementImpact } from '@/shared/entitlement-impact.ts';
import { applyPresetConfirm } from './confirms-features.ts';

describe('applyPresetConfirm', () => {
  it('says what a lost feature leaves behind, before nothing is deleted', () => {
    const impact = entitlementImpact(presetValues('business'), presetValues('standard'));
    const { description } = applyPresetConfirm('Season Pass', 'Ember Hall', impact);
    expect(description).toMatch(/LiveCode returns to Foil Run\. Nothing is deleted\.$/);
  });
});
