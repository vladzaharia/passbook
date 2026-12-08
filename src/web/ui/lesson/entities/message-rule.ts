import { observedAdapter } from '../observed-adapter.ts';

/** The person's own Test automatic messages since the lesson started (send-messages). */
export const adapter = observedAdapter({
  kind: 'message-rule',
  lessonId: 'send-messages',
  roots: [['admin', 'message-rules']],
});
