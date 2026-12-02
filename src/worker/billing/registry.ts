import { billingProviderDefinitions } from '../../generated/billing-providers.ts';
import { BillingProviderNotFound } from './errors.ts';
import type { BillingProvider, BillingProviderDefinition, ProviderEnv } from './provider.ts';
import { PROVIDER_ID } from './provider.ts';

const byId = new Map<string, BillingProviderDefinition>();
for (const def of billingProviderDefinitions) {
  if (!PROVIDER_ID.test(def.id) || byId.has(def.id))
    throw new Error(`billing provider id invalid or duplicate: ${def.id}`);
  byId.set(def.id, def);
}

/** Test seam: only `registry.testing.ts` writes this. Never part of the generated registry. */
export const definitionOverrides = new Map<string, BillingProviderDefinition>();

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
  const prefix = `BILLING_${id.toUpperCase().replaceAll('-', '_')}_`;
  return def.create({
    ...base,
    secret(name) {
      if (!name.startsWith(prefix)) return undefined;
      const value = env[name];
      return typeof value === 'string' ? value : undefined;
    },
  });
}
