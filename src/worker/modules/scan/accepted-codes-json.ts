import type { AcceptedCodes } from '../../../shared/contracts/accepted-codes.ts';
import { ValidationError } from '../../platform/errors.ts';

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

/** The column to store: null inherits, an empty set is refused (never stored as inherit). */
export function acceptedCodesColumn(codes: readonly string[] | null | undefined): string | null {
  if (codes == null) return null;
  if (codes.length === 0) throw new ValidationError('Pick at least one code.');
  return JSON.stringify(codes);
}
