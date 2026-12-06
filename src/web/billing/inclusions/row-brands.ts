import { BRAND as LIVECODE } from '@/generated/brand-marks/livecode.ts';
import { BRAND as LOBBY } from '@/generated/brand-marks/lobby.ts';
import { BRAND as MARQUEE } from '@/generated/brand-marks/marquee.ts';
import { BRAND as PASSPRINT } from '@/generated/brand-marks/passprint.ts';
import { BRAND as TAG } from '@/generated/brand-marks/tag.ts';
import { BRAND as TRUETAG } from '@/generated/brand-marks/truetag.ts';
import type { BrandMarkData } from '@/generated/brand-marks/types.ts';

const BY_KEY: Record<string, BrandMarkData> = {
  'passes.rolling': LIVECODE,
  'brand.liveCode': LIVECODE,
  print: PASSPRINT,
  'scanning.display': MARQUEE,
  'scanning.selfCheckIn': LOBBY,
  'scanning.kioskWalkIn': LOBBY,
};
const NFC: Record<string, BrandMarkData> = { basic: TAG, secure: TRUETAG };

/** The brand whose ticket stands for a feature row that names it, else undefined (the row icon shows). */
export function brandOfRow(key: string, optionId?: string): BrandMarkData | undefined {
  if (key === 'nfc') return optionId ? NFC[optionId] : undefined;
  return BY_KEY[key];
}
