import { NEAR } from './meter-state.ts';

export interface PunchOptions {
  slots?: number;
  /** Share of the limit where the row warns. */
  warnAt?: number;
  /** The overage cap in the same unit as the value; the last slot is the cap. */
  cap?: number;
}

export interface PunchModel {
  slots: number;
  on: number;
  off: number;
  over: number;
  warn: boolean;
  capSlot: boolean;
  unlimited: boolean;
}

/**
 * One row of punches. No limit has no dots. Above 0 shows at least one, below the limit at most
 * slots-1, so a full row means at or over the limit. Over fills `over` marks up to the cap slot.
 */
export function punchModel(
  value: number,
  limit: number | null,
  opts: PunchOptions = {},
): PunchModel {
  const slots = opts.slots ?? 10;
  const capSlot = opts.cap !== undefined;
  if (limit === null) {
    return { slots: 0, on: 0, off: 0, over: 0, warn: false, capSlot: false, unlimited: true };
  }
  const warn = limit > 0 && value / limit >= (opts.warnAt ?? NEAR);
  const base = { slots, warn, capSlot, unlimited: false };
  if (value <= 0) return { ...base, on: 0, off: slots, over: 0 };
  if (value < limit) {
    const on = Math.min(slots - 1, Math.max(1, Math.round((value / limit) * slots)));
    return { ...base, on, off: slots - on, over: 0 };
  }
  if (value === limit) return { ...base, on: slots, off: 0, over: 0 };
  const room = opts.cap !== undefined ? opts.cap - limit : 0;
  const over =
    room > 0 ? Math.min(slots, Math.max(1, Math.ceil(((value - limit) / room) * slots))) : slots;
  return { ...base, on: slots - over, off: 0, over };
}
