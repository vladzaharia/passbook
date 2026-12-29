import type { ActBody } from '../machine/ports.ts';

// Only a check-in denied before its claim may start the private interaction. No value, PIN,
// group, override, manual pass selection, direction or cross-session continuation can be replayed.
export function eligible(body: ActBody) {
  return (
    !('passId' in body.input) &&
    Object.keys(body).every((key) =>
      ['input', 'idempotencyKey', 'actionId', 'clientTs', 'dayStart'].includes(key),
    )
  );
}
