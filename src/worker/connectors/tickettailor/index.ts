import { namedWebhookConnector } from '../webhook-push/recipes/named.ts';

export default namedWebhookConnector({
  type: 'tickettailor',
  displayName: 'Ticket Tailor',
  description: 'Tickets sold.',
  order: 25,
  recipes: ['tickettailor-tickets'],
});
