import type { BillingProviderDefinition } from './provider.ts';
import { addDefinitionOverride } from './registry.ts';

/** Adds fixture definitions for one test; the returned function removes them. */
export function withProviderDefinitions(defs: readonly BillingProviderDefinition[]): () => void {
  const removers = defs.map(addDefinitionOverride);
  return () => {
    for (const remove of removers) remove();
  };
}
