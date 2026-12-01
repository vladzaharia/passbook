// Rank rule for the passes one tag could open (design §7): inside first, then reusable before single-use, then
// the server's `ordered()` keys. The server ranks; an offline door keeps the roster's order and adjusts only
// for live `inside` and `status`. Pure.

/** How a pass is used at a door: `single` is spent by one entry. */
export type PassUseMode = 'single' | 'daily' | 'in_out' | 'unlimited';

/**
 * Memberships, time-based and unlimited passes: a tap never spends them. One predicate for the device and the
 * server (package TR3 adopts it in `modules/scan/tag-choose.ts`).
 */
export const isReusable = (mode: PassUseMode): boolean => mode !== 'single';

export interface TagPassRank {
  /** `isReusable(mode)`: a tap never spends it. */
  reusable: boolean;
  /** Already checked in. */
  inside: boolean;
  /** Voided or removed. */
  inactive: boolean;
  guest: boolean;
  /** The pass the binding was made on. */
  anchor: boolean;
  createdAt: number;
  id: string;
}

const flag = (v: boolean): number => (v ? 1 : 0);

/** Inside first, then reusable, then the existing keys: active, members before guests, the anchor, oldest, id. */
export function compareTagPasses(a: TagPassRank, b: TagPassRank): number {
  const x = [
    flag(!a.inside),
    flag(!a.reusable),
    flag(a.inactive),
    flag(a.guest),
    flag(!a.anchor),
    a.createdAt,
  ];
  const y = [
    flag(!b.inside),
    flag(!b.reusable),
    flag(b.inactive),
    flag(b.guest),
    flag(!b.anchor),
    b.createdAt,
  ];
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function rankTagPasses<T extends TagPassRank>(list: readonly T[]): T[] {
  return [...list].sort(compareTagPasses);
}
