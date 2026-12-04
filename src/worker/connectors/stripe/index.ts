import { CONNECTOR_NAME } from '../../../shared/copy/connectors.ts';
import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'stripe',
  displayName: CONNECTOR_NAME.stripe,
  description: 'Subscriptions and payments.',
  order: 22,
  recipes: ['stripe-subscriptions', 'stripe-payments'],
});
