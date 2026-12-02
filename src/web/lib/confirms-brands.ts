import type { ConfirmCopy } from './confirms.ts';

/** Retiring a brand's (or the org's) Apple ID: new passes sign elsewhere, issued ones keep working. */
export function retireAppleIdConfirm(opts: {
  passTypeId: string;
  passes: number;
  /** The org's own ID: the brands that fall back with it. */
  fallbackBrands?: number;
}): ConfirmCopy {
  const { passTypeId, passes, fallbackBrands } = opts;
  const own = fallbackBrands !== undefined;
  const keep = `${passes} ${passes === 1 ? 'pass keeps' : 'passes keep'} working.`;
  const description = own
    ? `New passes sign with PassBook's ID${fallbackBrands > 0 ? `, including ${fallbackBrands} ${fallbackBrands === 1 ? 'brand' : 'brands'}` : ''}. ${keep}`
    : `New passes sign with ${passTypeId}. ${keep}`;
  return { title: 'Retire this Apple ID?', confirmLabel: 'Retire', description, typed: true };
}

/** Archiving a brand: its slot frees up; templates must have moved first. */
export function archiveBrandConfirm(name: string): ConfirmCopy {
  return {
    title: `Archive ${name}?`,
    confirmLabel: 'Archive brand',
    description: 'Its Apple ID retires and the slot frees up.',
    typed: false,
  };
}
