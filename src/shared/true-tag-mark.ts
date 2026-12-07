import type { ScanManifest } from '../passkit/types.ts';
import { layerOf } from './accepted-codes.ts';

/**
 * Whether a template's passes carry the TrueTag mark: its own door policy takes a TrueTag and refuses a
 * Basic tag. Unset (the org default, which takes every kind) and invalid both mean no mark.
 */
export const trueTagMarked = (scan: Pick<ScanManifest, 'acceptedCodes'> | undefined): boolean => {
  const layer = layerOf(scan?.acceptedCodes);
  if (!layer) return false;
  return layer.includes('secure-nfc') && !layer.includes('basic-nfc');
};
