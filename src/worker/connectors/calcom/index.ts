import { CONNECTOR_NAME } from '../../../shared/copy/connectors.ts';
import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'calcom',
  displayName: CONNECTOR_NAME.calcom,
  description: 'Bookings.',
  order: 24,
  recipes: ['calcom-bookings'],
});
