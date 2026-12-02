import { CONNECTOR_NAME } from '../../../shared/copy/connectors.ts';
import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'tickettailor',
  displayName: CONNECTOR_NAME.tickettailor,
  description: 'Tickets sold.',
  order: 25,
  recipes: ['tickettailor-tickets'],
});
