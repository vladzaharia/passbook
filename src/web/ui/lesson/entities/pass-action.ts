import { passKeys } from '../../../admin/passes/api.ts';
import { observedAdapter } from '../observed-adapter.ts';

/** The person's own edit, device update, link rotation, void and unvoid of a kit pass (manage-a-pass). */
export const adapter = observedAdapter({
  kind: 'pass-action',
  lessonId: 'manage-a-pass',
  roots: [passKeys.all],
});
