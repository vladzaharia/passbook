import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'shopify',
  displayName: 'Shopify',
  description: 'Orders and customers from your store.',
  order: 21,
  recipes: ['shopify-orders', 'shopify-customers'],
});
