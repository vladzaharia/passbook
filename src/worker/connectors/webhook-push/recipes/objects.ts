import type { RecipeId } from '../../../../shared/contracts/connections.ts';
import type { ObjectCatalog } from '../../types-capabilities.ts';
import { RECIPES } from './index.ts';

type Named = Exclude<RecipeId, 'custom'>;

/** The object each sender recipe carries, and the upstream permission its webhooks need. */
const RECIPE_OBJECT: Readonly<Record<Named, { key: string; label: string; scope: string }>> = {
  'shopify-orders': { key: 'orders', label: 'Orders', scope: 'Read orders' },
  'shopify-customers': { key: 'customers', label: 'Customers', scope: 'Read customers' },
  'stripe-subscriptions': {
    key: 'subscriptions',
    label: 'Subscriptions',
    scope: 'Read subscriptions',
  },
  'stripe-payments': { key: 'payments', label: 'Payments', scope: 'Read payments' },
  'calcom-bookings': { key: 'bookings', label: 'Bookings', scope: 'Read bookings' },
  'woocommerce-orders': { key: 'orders', label: 'Orders', scope: 'Read orders' },
  'tickettailor-tickets': { key: 'tickets', label: 'Tickets', scope: 'Read tickets' },
};

export const recipeObjectKey = (recipe: Named): string => RECIPE_OBJECT[recipe].key;

/** One object per recipe, with the recipe's output fields as inbound fields. */
export function recipeObjects(recipes: readonly Named[]): ObjectCatalog {
  return Object.fromEntries(
    recipes.map((id) => {
      const { key, label, scope } = RECIPE_OBJECT[id];
      const fields = Object.fromEntries(
        Object.entries(RECIPES[id].outputFields).map(([name, f]) => [
          name,
          { type: f.type, direction: 'in' as const },
        ]),
      );
      return [key, { label, scope, fields }];
    }),
  );
}
