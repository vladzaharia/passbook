import type { AccessRequestState } from '@/shared/contracts/access-requests.ts';
import type { Tone } from '@/web/lib/status.ts';

export const STATE_TONE: Record<AccessRequestState, Tone> = {
  pending: 'warning',
  invited: 'info',
  done: 'success',
  declined: 'neutral',
};
