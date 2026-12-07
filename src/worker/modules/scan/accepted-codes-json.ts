import type { AcceptedCodes } from '../../../shared/contracts/accepted-codes.ts';

/**
 * A stored `accepted_codes` column: null inherits. A value the schema would refuse is returned as
 * stored, and `layerOf` turns it into "accepts nothing", so a damaged value never loosens a door.
 */
export function parseAcceptedCodes(raw: string | null | undefined): AcceptedCodes | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as AcceptedCodes) : [];
  } catch {
    return [];
  }
}
