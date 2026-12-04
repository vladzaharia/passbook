import { describe, expect, it } from 'vitest';
import { connectors } from '@/worker/connectors/registry.ts';
import { RECIPE_NAME, recipeName } from './entitlement-options.ts';

/** The `type/recipe` entries a plan can name: a named connector's `webhook`, a sender's `custom` and each recipe. */
const registered = (): string[] =>
  connectors.list().flatMap((def) => {
    if (def.type === 'webhook-push')
      return ['custom', ...(def.recipes ?? []).map((r) => r.id)].map((r) => `${def.type}/${r}`);
    return (def.recipes ?? []).length > 0 ? [`${def.type}/webhook`] : [];
  });

describe('recipeName', () => {
  it('names every recipe the registry knows, and nothing else', () => {
    expect(Object.keys(RECIPE_NAME).sort()).toEqual(registered().sort());
  });

  it('keeps the id of a recipe it has no name for', () => {
    expect(recipeName('shopify', 'webhook')).toBe('Webhook');
    expect(recipeName('shopify', 'orders')).toBe('orders');
    expect(recipeName('toString', 'x')).toBe('x');
  });
});
