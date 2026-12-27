import type { AcceptedCodes } from '../../../shared/contracts/accepted-codes.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { parseAcceptedCodes } from './accepted-codes-json.ts';
import { RACE_EVENT_BY_ID } from './race-tags.ts';

export interface ScanEventRow {
  id: string;
  orgId: string;
  mode: Mode;
  name: string;
  matchInput: string | null;
  matchValues: string | null;
  opensAt: number;
  closesAt: number;
  timeZone: string;
  capacity: number | null;
  reentry: boolean;
  hardLimit?: boolean;
  unitAdmission?: boolean;
  /** The event's own accepted codes; null inherits. */
  acceptedCodes?: AcceptedCodes | null;
  note: string | null;
  updatedAt: number;
  archivedAt: number | null;
}

export interface Raw {
  id: string;
  org_id: string;
  mode: Mode;
  name: string;
  match_input: string | null;
  match_values: string | null;
  opens_at: number;
  closes_at: number;
  time_zone: string;
  capacity: number | null;
  reentry: number;
  hard_limit: number;
  unit_admission?: number;
  accepted_codes?: string | null;
  note: string | null;
  updated_at: number;
  archived_at: number | null;
}

export const EVENT_SQL = `${RACE_EVENT_BY_ID} SELECT id, org_id, mode, name, match_input, match_values, opens_at, closes_at, time_zone,
            capacity, reentry, hard_limit, accepted_codes, note, updated_at, archived_at, EXISTS (SELECT 1 FROM admission_scopes a WHERE a.id=scan_events.id) AS unit_admission FROM scan_events WHERE id = ? AND org_id = ?`;

export const toEvent = (r: Raw): ScanEventRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  name: r.name,
  matchInput: r.match_input,
  matchValues: r.match_values,
  opensAt: r.opens_at,
  closesAt: r.closes_at,
  timeZone: r.time_zone,
  capacity: r.capacity,
  reentry: r.reentry === 1,
  hardLimit: r.hard_limit === 1,
  ...(r.unit_admission ? { unitAdmission: true } : {}),
  acceptedCodes: parseAcceptedCodes(r.accepted_codes),
  note: r.note,
  updatedAt: r.updated_at,
  archivedAt: r.archived_at,
});
