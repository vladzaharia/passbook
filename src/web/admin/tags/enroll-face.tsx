import { TAG_COPY, TAG_ERROR_COPY } from '@/shared/copy/tags.ts';
import type { Enrollment } from './enroll-api.ts';
import { fill } from './words.ts';

const D = TAG_COPY.dialog;
/** The request cannot go on: the pass changed hands or no longer works. */
const CLOSING = new Set<string>([
  'TAG_HOLDER_CHANGED',
  'TAG_PASS_VOIDED',
  'TAG_PASS_REMOVED',
  'TAG_PASS_EXPIRED',
]);

export type EndKind = 'again' | 'back' | 'close';

/** What an ended request says, and which footer follows: Send again, Back, or Close. */
export function endedOutcome(
  e: Enrollment,
  scanner: string,
): { tone: 'warning' | 'danger'; title: string; sub?: string; kind: EndKind } | null {
  const v = { scanner };
  switch (e.state) {
    case 'pending':
    case 'done':
      return null;
    case 'cancelled':
    case 'declined':
      return { tone: 'warning', title: fill(D.cancelledThere, v), kind: 'again' };
    case 'expired':
      return {
        tone: 'warning',
        title: fill(D.timeout.headline, v),
        sub: D.timeout.sub,
        kind: 'again',
      };
    case 'failed':
      if (e.errorCode === 'SCANNER_OFFLINE')
        return { tone: 'warning', title: fill(D.offline, v), kind: 'back' };
      if (e.errorCode && CLOSING.has(e.errorCode))
        return { tone: 'danger', title: TAG_ERROR_COPY[e.errorCode], kind: 'close' };
      return { tone: 'danger', title: fill(D.gone, v), kind: 'back' };
  }
}
