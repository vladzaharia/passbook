import { describe, expect, it } from 'vitest';
import { managedIdAddOn } from './addon-price.ts';

describe('managedIdAddOn', () => {
  it('prices from the catalog on Season Pass and Backstage', () => {
    expect(managedIdAddOn('standard')?.price).toBe('$29 a month');
    expect(managedIdAddOn('business')?.price).toBe('$29 a month');
  });
  it('sells none where the plan includes IDs or has none to sell', () => {
    expect(managedIdAddOn('trial')).toBeNull();
    expect(managedIdAddOn(null)).toBeNull();
  });
});
