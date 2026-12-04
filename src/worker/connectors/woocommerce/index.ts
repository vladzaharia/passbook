import { CONNECTOR_NAME } from '../../../shared/copy/connectors.ts';
import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'woocommerce',
  displayName: CONNECTOR_NAME.woocommerce,
  description: 'Orders from your store.',
  order: 23,
  recipes: ['woocommerce-orders'],
});
