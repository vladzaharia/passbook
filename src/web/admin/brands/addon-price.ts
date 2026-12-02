import { formatMinor } from '@/shared/catalog/format.ts';
import { addonsFor } from '@/shared/catalog/offers.ts';
import { PLAN_IDS, type PlanId } from '@/shared/catalog/types.ts';
import { CATALOG_V1 } from '@/shared/catalog/v1.ts';

const isPlan = (id: string | null | undefined): id is PlanId =>
  !!id && (PLAN_IDS as readonly string[]).includes(id);

/** The add-on that sells one more managed Apple ID on `preset`, priced from the catalog; null where none is sold. */
export function managedIdAddOn(
  preset: string | null | undefined,
): { price: string; iconKey: string } | null {
  if (!isPlan(preset)) return null;
  const offer = addonsFor(CATALOG_V1, preset, 'identity.managed');
  if (!offer?.addon.sellable) return null;
  return { price: `${formatMinor(offer.totalMinor)} a month`, iconKey: offer.addon.iconKey };
}
