import { billingProviderDefinitions } from '../../generated/billing-providers.ts';
import { BillingProviderNotFound } from './errors.ts';
import type { BillingProvider, BillingProviderDefinition, ProviderEnv } from './provider.ts';
import { PROVIDER_ID } from './provider.ts';

const byId = new Map<string, BillingProviderDefinition>();
const definitionOverrides = new Map<string, BillingProviderDefinition>();

const prefixOf = (id: string) => `BILLING_${id.toUpperCase().replaceAll('-', '_')}_`;

function admit(def: BillingProviderDefinition, ...against: Map<string, unknown>[]) {
  if (!PROVIDER_ID.test(def.id) || against.some((m) => m.has(def.id)))
    throw new Error(`billing provider id invalid or duplicate: ${def.id}`);
  const p = prefixOf(def.id);
  for (const m of against)
    for (const other of m.keys()) {
      const q = prefixOf(other);
      if (p.startsWith(q) || q.startsWith(p))
        throw new Error(`billing provider ${def.id} shares a secret prefix with ${other}`);
    }
}

for (const def of billingProviderDefinitions) {
  admit(def, byId);
  byId.set(def.id, def);
}

/**
 * Test seam, called only by `registry.testing.ts`: adds a fixture definition. A generated provider cannot be
 * replaced, so no importer can swap a real definition. Returns the function that removes it.
 */
export function addDefinitionOverride(def: BillingProviderDefinition): () => void {
  if (byId.has(def.id))
    throw new Error(`billing provider ${def.id} is generated and cannot be overridden`);
  admit(def, byId, definitionOverrides);
  definitionOverrides.set(def.id, def);
  return () => {
    definitionOverrides.delete(def.id);
  };
}

export function providerDefinitions(): readonly BillingProviderDefinition[] {
  return [...new Map([...byId, ...definitionOverrides]).values()];
}

export function providerDefinition(id: string): BillingProviderDefinition {
  const def = definitionOverrides.get(id) ?? byId.get(id);
  if (!def) throw new BillingProviderNotFound();
  return def;
}

type Base = Omit<ProviderEnv, 'secret'>;

/** Builds a provider whose `secret()` reads only `BILLING_<ID>_*` names of the worker env. */
export function providerFor(env: Record<string, unknown>, base: Base, id: string): BillingProvider {
  const def = providerDefinition(id);
  const prefix = prefixOf(id);
  return def.create({
    ...base,
    secret(name) {
      if (!name.startsWith(prefix)) return undefined;
      // Computed read of BILLING_<ID>_* only; listed in the binding checkers' reviewed files (owner step).
      const value = env[name];
      return typeof value === 'string' ? value : undefined;
    },
  });
}
