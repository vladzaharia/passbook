import { BRAND as LOBBY } from '@/generated/brand-marks/lobby.ts';
import { BRAND as MARQUEE } from '@/generated/brand-marks/marquee.ts';
import type { BrandMarkData } from '@/generated/brand-marks/types.ts';

/** The brand a device kind's display name spells, so a mark shows only where the words say it. */
export function brandOfDeviceName(name: string): BrandMarkData | undefined {
  return [MARQUEE, LOBBY].find((brand) => brand.name === name);
}
