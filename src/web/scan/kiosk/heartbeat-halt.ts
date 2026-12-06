/** The halt a heartbeat answer leaves: a lapsed plan suspends, a pause pauses, a closed kiosk stays closed. */
export function heartbeatHalt(
  res: { paused?: boolean; view?: { suspended?: unknown } | null },
  current: string | null,
): 'suspended' | 'paused' | 'closed' | null {
  if (res.view?.suspended) return 'suspended';
  if (res.paused) return 'paused';
  return current === 'closed' ? 'closed' : null;
}
