import { broadcastKeys } from '../../../admin/messages/api.ts';
import { observedAdapter } from '../observed-adapter.ts';

/** The person's own Test messages since the lesson started (send-messages). */
export const adapter = observedAdapter({
  kind: 'broadcast',
  lessonId: 'send-messages',
  roots: [broadcastKeys.all],
});
