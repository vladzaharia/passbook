import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'calcom',
  displayName: 'Cal.com',
  description: 'Bookings.',
  order: 24,
  recipes: ['calcom-bookings'],
});
