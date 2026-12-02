import type { BillingProviderDefinition } from './provider.ts';
import { definitionOverrides } from './registry.ts';

/** Adds fixture definitions for one test; the returned function removes them. */
export function withProviderDefinitions(defs: readonly BillingProviderDefinition[]): () => void {
  for (const def of defs) definitionOverrides.set(def.id, def);
  return () => {
    for (const def of defs) definitionOverrides.delete(def.id);
  };
}
