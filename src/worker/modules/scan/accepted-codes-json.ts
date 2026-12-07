import type { AcceptedCodes } from '../../../shared/contracts/accepted-codes.ts';
import { ValidationError } from '../../platform/errors.ts';
import { createLogger } from '../../platform/log.ts';

const log = createLogger({ module: 'accepted-codes' });

/**
 * A stored `accepted_codes` column: only null (or absent) inherits. Blank, unreadable or non-array text is
 * invalid and becomes "accepts nothing" (`layerOf`), logged with a stable code, so a damaged value never
 * loosens a door.
 */
export function parseAcceptedCodes(raw: string | null | undefined): AcceptedCodes | null {
  if (raw === null || raw === undefined) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) return v as AcceptedCodes;
  } catch (error) {
    log.error('scan.accepted_codes_unreadable', {
      code: 'ACCEPTED_CODES_UNREADABLE',
      error: error instanceof Error ? error.message : 'parse',
    });
    return [];
  }
  log.error('scan.accepted_codes_unreadable', { code: 'ACCEPTED_CODES_UNREADABLE' });
  return [];
}

/** The column to store: null inherits, an empty set is refused (never stored as inherit). */
export function acceptedCodesColumn(codes: readonly string[] | null | undefined): string | null {
  if (codes == null) return null;
  if (codes.length === 0) throw new ValidationError('Pick at least one code.');
  return JSON.stringify(codes);
}
