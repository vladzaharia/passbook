export type MeterState = 'ok' | 'near' | 'full';

/** A limit reads as near at this share of its cap. */
export const NEAR = 0.8;

/** The one rule for near and full: punch rows and progress bars agree. */
export function meterState(used: number | null, limit: number | null): MeterState {
  if (limit === 0 && used !== null && used > 0) return 'full';
  const share = limit !== null && limit > 0 && used !== null ? used / limit : 0;
  return share >= 1 ? 'full' : share >= NEAR ? 'near' : 'ok';
}
