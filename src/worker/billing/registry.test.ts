import { describe, expect, it } from 'vitest';
import { billingProviderDefinitions } from '../../generated/billing-providers.ts';
import { BillingProviderNotFound } from './errors.ts';
import { PROVIDER_ID } from './provider.ts';
import { addDefinitionOverride, providerDefinition, providerDefinitions } from './registry.ts';

describe('billing provider registry', () => {
  it('has unique, well-formed ids and includes manual', () => {
    const ids = billingProviderDefinitions.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(PROVIDER_ID);
    expect(ids).toContain('manual');
    expect(providerDefinitions()).toHaveLength(ids.length);
  });

  it('resolves a definition and refuses an unknown id', () => {
    expect(providerDefinition('manual').id).toBe('manual');
    expect(() => providerDefinition('nope')).toThrow(BillingProviderNotFound);
  });

  it('refuses an override of a generated id', () => {
    expect(() => addDefinitionOverride(providerDefinition('manual'))).toThrow(/generated/);
  });

  it('refuses overlapping secret prefixes and malformed override ids', () => {
    const def = providerDefinition('manual');
    const remove = addDefinitionOverride({ ...def, id: 'foo' });
    try {
      expect(() => addDefinitionOverride({ ...def, id: 'foo-bar' })).toThrow(/secret prefix/);
    } finally {
      remove();
    }
    expect(() => addDefinitionOverride({ ...def, id: 'Foo_x' })).toThrow(/invalid/);
  });
});
