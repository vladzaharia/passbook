import type { ScanHelpRaise } from '../../../shared/contracts/scan-help.ts';
import { inputBody, wireOf } from '../machine/commands-wire.ts';
import type { ScanState } from '../machine/types.ts';

type Hold = Extract<ScanState['loop'], { s: 'verdict' }>;

/**
 * The held act as the server re-derives it (SDA §6). The draft never holds a PIN, so nothing
 * secret leaves; the act goes again with `approval.requestId` when it is approved.
 */
export function helpRaiseOf(
  hold: Hold,
  direction: 'in' | 'out' | null | undefined,
): Omit<ScanHelpRaise, 'idempotencyKey'> | null {
  const d = hold.draft;
  if (!d) return null;
  return {
    kind: 'approval',
    topic: 'act',
    act: {
      idempotencyKey: hold.key ?? hold.input.id,
      input: inputBody(wireOf(hold.input)),
      clientTs: Date.now(),
      actionId: d.actionId,
      ...(d.amount !== null ? { amount: d.amount } : {}),
      ...(direction === 'out' ? { direction: 'out' as const } : {}),
      ...(d.overrideOf ? { overrideOf: d.overrideOf } : {}),
      ...(d.value !== undefined ? { value: d.value as never } : {}),
      ...(d.expectedVersion !== undefined ? { expectedVersion: d.expectedVersion } : {}),
      ...(d.confirmed ? { confirmed: true } : {}),
      ...(d.group ? { group: 'bundle' as const } : {}),
    },
  };
}
