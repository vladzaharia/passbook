// Rank rule for the passes one tag could open (design §7). The server ranks; an offline door keeps the
// roster's order and adjusts only for live `inside` and `status`. Pure.

export interface TagPassRank {
  /** Memberships, time-based and unlimited passes: a tap never spends them. Single-use and consuming passes are not. */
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

/** Reusable first, then the existing keys: inside, active, members before guests, the anchor, oldest, id. */
export function compareTagPasses(a: TagPassRank, b: TagPassRank): number {
  const x = [
    flag(!a.reusable),
    flag(!a.inside),
    flag(a.inactive),
    flag(a.guest),
    flag(!a.anchor),
    a.createdAt,
  ];
  const y = [
    flag(!b.reusable),
    flag(!b.inside),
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
