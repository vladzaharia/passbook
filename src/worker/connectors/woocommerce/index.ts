import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'woocommerce',
  displayName: 'WooCommerce',
  description: 'Orders from your store.',
  order: 23,
  recipes: ['woocommerce-orders'],
});
