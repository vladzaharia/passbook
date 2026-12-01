import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'stripe',
  displayName: 'Stripe',
  description: 'Subscriptions and payments.',
  order: 22,
  recipes: ['stripe-subscriptions', 'stripe-payments'],
});
