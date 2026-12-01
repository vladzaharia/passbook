import type { AssistantStatus } from '@/shared/contracts/assistant.ts';
import { creditTone } from '../../ui/credit-chip.tsx';

export type CreateGate =
  | { kind: 'ok'; left: number | null; tone: 'ok' | 'low' }
  | { kind: 'out' }
  | { kind: 'paused' };

/** What the Describe step shows and whether Create may run, from the status. */
export function gateOf(status: AssistantStatus): CreateGate {
  if (status.paused || status.reason === 'budget_paused') return { kind: 'paused' };
  const { limit, used } = status.credits;
  const left = limit === null ? null : Math.max(0, limit - used);
  if (left !== null && left <= 0) return { kind: 'out' };
  const tone = creditTone(left, limit);
  return { kind: 'ok', left, tone: tone === 'low' ? 'low' : 'ok' };
}

export const creditsLeft = (status: AssistantStatus): number | null =>
  status.credits.limit === null ? null : Math.max(0, status.credits.limit - status.credits.used);
