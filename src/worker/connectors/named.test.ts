import { describe, expect, it } from 'vitest';
import { RECIPE_CONNECTOR } from '../../shared/contracts/connections-mapping.ts';
import { connectors } from './registry.ts';
import { RECIPES } from './webhook-push/recipes/index.ts';

const NAMED = ['shopify', 'stripe', 'woocommerce', 'calcom', 'tickettailor'];

describe('named webhook connectors', () => {
  it('registers each vendor with its own recipes and a setup guide', () => {
    for (const type of NAMED) {
      const def = connectors.get(type);
      expect(def?.capabilities.inbound?.webhook).toBe('manual');
      const ids = (def?.recipes ?? []).map((r) => r.id);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(RECIPE_CONNECTOR[id as keyof typeof RECIPE_CONNECTOR]).toBe(type);
        expect(RECIPES[id as keyof typeof RECIPES].setup.version).toBeTruthy();
      }
    }
    expect(connectors.list().map((d) => d.type)).toEqual(expect.arrayContaining(NAMED));
    expect(connectors.list().map((d) => d.type)).not.toContain('webhook-push/shopify-orders');
  });

  it('keeps webhook-push for custom', () => {
    expect(connectors.get('webhook-push')?.configSchema.parse({})).toMatchObject({
      recipe: 'custom',
    });
  });

  it('loads an alias config: the type carries the recipe', () => {
    const alias = connectors.get('webhook-push/shopify-customers');
    expect(alias?.type).toBe('webhook-push/shopify-customers');
    expect(alias?.configSchema.parse({})).toMatchObject({ recipe: 'shopify-customers' });
    expect(alias?.configSchema.parse({ acceptTestEvents: true })).toMatchObject({
      recipe: 'shopify-customers',
      acceptTestEvents: true,
    });
    expect(connectors.get('webhook-push/custom')).toBeUndefined();
  });
});
