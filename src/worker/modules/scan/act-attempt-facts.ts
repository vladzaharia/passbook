import { type SeenRead, withCodeFacts } from './accepted.ts';
import { attempt } from './act-attempt.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';

type AttemptArgs = Parameters<typeof attempt> extends [...infer R, SeenRead] ? R : never;

/** `attempt`, with what the door read recorded on the outcome (`code`, and `liveCode` on a LiveCode pass). */
export async function attemptWithFacts(...args: AttemptArgs): Promise<ScanEvaluation> {
  const seen: SeenRead = {};
  return withCodeFacts(await attempt(...args, seen), seen);
}
