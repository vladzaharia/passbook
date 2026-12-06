// One pill background for every brand, from foils.json `pill` (the per-brand pillBg is retired).
export interface Pill {
  light: string;
  dark: string;
}

/** foils.json must carry `pill`; a missing one would write `undefined` into the css. */
export function readPill(foils: { pill?: Pill }): Pill {
  if (!foils.pill?.light || !foils.pill?.dark)
    throw new Error('assets/brands/foils.json has no "pill" with light and dark colours');
  return foils.pill;
}

export const withPill = <T extends object>(
  f: { light: T; dark: T },
  pill: Pill,
): { light: T & { pillBg: string }; dark: T & { pillBg: string } } => ({
  light: { ...f.light, pillBg: pill.light },
  dark: { ...f.dark, pillBg: pill.dark },
});
