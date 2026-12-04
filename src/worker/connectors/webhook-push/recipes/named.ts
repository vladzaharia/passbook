import { z } from 'zod';
import type { RecipeId } from '../../../../shared/contracts/connections.ts';
import { type ConnectorDefinition, ConnectorError, declareCapabilities } from '../../types.ts';
import { RECIPE_INFOS, RECIPES, verifyRecipe } from './index.ts';
import { recipeObjectKey, recipeObjects } from './objects.ts';

interface Named {
  type: string;
  displayName: string;
  description: string;
  order: number;
  /** The first is the default. */
  recipes: readonly [Exclude<RecipeId, 'custom'>, ...Exclude<RecipeId, 'custom'>[]];
}

/** A vendor's signed webhooks as a connector of its own: the recipes of `webhook-push`, named. */
export function namedWebhookConnector(n: Named) {
  const config = z.object({
    recipe: z.enum(n.recipes).default(n.recipes[0]).meta({ 'x-label': 'Events' }),
    acceptTestEvents: z
      .boolean()
      .default(false)
      .meta({ 'x-label': 'Accept test-mode events', 'x-group': 'Advanced' }),
    passPer: z.enum(['order', 'line_item']).default('order').meta({ 'x-label': 'Pass per' }),
  });
  const definition: ConnectorDefinition<z.infer<typeof config>, undefined> = {
    type: n.type,
    version: 2,
    displayName: n.displayName,
    description: n.description,
    category: 'apis',
    objects: recipeObjects(n.recipes),
    objectOf: (c) => recipeObjectKey(c.recipe),
    order: n.order,
    capabilities: declareCapabilities({ inbound: { webhook: 'manual' }, auth: 'secret' }),
    egress: () => [],
    webhookReferenceMode: 'embedded-required',
    configSchema: config,
    outputFields: {},
    fixedConfig: ['recipe'],
    recipes: RECIPE_INFOS.filter((r) => (n.recipes as readonly string[]).includes(r.id)),
    defaults: {
      intervalSeconds: 3600,
      maxConcurrency: 1,
      requestsPerMinute: 60,
      timeoutMs: 15_000,
    },

    async test(ctx) {
      if (!ctx.webhookSecret) throw new ConnectorError('CONFIG', { permanent: true });
      return { ok: true, detail: 'Waiting for signed webhooks.' };
    },

    async fetchRecord() {
      return { status: 'not_modified' };
    },

    verifyWebhook(ctx, req) {
      const c = ctx.connection.config;
      return verifyRecipe(RECIPES[c.recipe], ctx, req, {
        acceptTestEvents: c.acceptTestEvents,
        passPer: c.passPer,
      });
    },
  };
  return definition;
}
