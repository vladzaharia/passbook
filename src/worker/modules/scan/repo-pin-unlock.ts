import { type GrantPart, writePart } from '../../platform/authority-include.ts';
import { RACE_PIN_UNLOCK } from './race-tags.ts';
import { namedDayKey } from './repo-pin-tag.ts';

/** Unlock: the person's wrong-PIN day ends only with the admin's grant, in its batch. */
export const clearNamedDayPart = (staffId: string): GrantPart =>
  writePart(
    'DELETE FROM counters WHERE key = ? AND {grant}',
    [namedDayKey(staffId)],
    RACE_PIN_UNLOCK,
  );
