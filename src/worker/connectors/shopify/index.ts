import { CONNECTOR_NAME } from '../../../shared/copy/connectors.ts';
import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'shopify',
  displayName: CONNECTOR_NAME.shopify,
  description: 'Orders and customers from your store.',
  order: 21,
  recipes: ['shopify-orders', 'shopify-customers'],
});
