import { describe, expect, it } from 'vitest';
import { defineRegistry } from '../registry.ts';
import definition from './index.ts';
import { zapierSetup } from './setup-guide.ts';

describe('zapier connector', () => {
  it('registers with no read or write and a key side and a Zapier side in its guide', () => {
    expect(defineRegistry([definition]).get('zapier')).toBe(definition);
    expect(definition.capabilities.read).toBeUndefined();
    expect(definition.capabilities.write).toBeUndefined();
    expect(definition.capabilities.auth).toBe('none');
    expect(zapierSetup.steps.map((s) => s.side)).toEqual(['passbook', 'provider', 'provider']);
  });
});
