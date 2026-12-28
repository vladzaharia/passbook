/**
 * One NDJSON file of the archive. `select` binds the org as `?1`, the last rowid as `?2` and the page size as
 * `?3`. Columns are listed by hand: secrets (tokens, hashes, keys, sealed copies, PINs) never leave.
 */
export interface ExportEntity {
  name: string;
  select: string;
}

export const page = (cols: string, from: string, where: string, rowid: string) =>
  `SELECT ${rowid} AS rid, ${cols} FROM ${from} WHERE ${where} AND ${rowid} > ?2 ORDER BY ${rowid} LIMIT ?3`;
export const inOrg = (name: string, cols: string, table = name, extra = '') =>
  ({ name, select: page(cols, table, `org_id = ?1${extra}`, 'rowid') }) satisfies ExportEntity;

/** For WITHOUT ROWID tables: the cursor is the row's place in primary key order. */
export const keyed = (cols: string, from: string, where: string, order: string) =>
  `SELECT rid, ${cols} FROM (SELECT ROW_NUMBER() OVER (ORDER BY ${order}) AS rid, ${cols} FROM ${from} WHERE ${where}) WHERE rid > ?2 ORDER BY rid LIMIT ?3`;

// Only issuer policy, inventory and admission records belong in this archive.
export const PHYSICAL_ENTITIES: readonly ExportEntity[] = [
  inOrg(
    'profile_sharing_policies',
    'mode, policy_id, version, terms_json, approved_at, retired_at',
  ),
  inOrg(
    'pass_profile_policies',
    'id, mode, pass_id, release_id, policy_id, policy_version, family_id, action, required, ask_at, source, created_at',
  ),
  inOrg('profile_desk_permissions', 'mode, staff_id, may_open, may_reset, may_skip, may_card'),
  inOrg('carriers', 'id, mode, profile, custody_state, created_at'),
  inOrg('carrier_environments', 'id, mode, carrier_id, slot, system, state'),
  inOrg('tag_record_trust', 'id, mode, profile, epoch, proposed_at, approved_at, compromised_at'),
  inOrg('tag_record_catalogs', 'id, mode, trust_id, issued_at, proposed_at, approved_at'),
  inOrg('admission_scopes', 'id, mode, opens_at, closes_at, places, arrivals'),
  inOrg('admission_capacity', 'mode, scope_id, dimension, maximum, committed, delegated'),
  inOrg('event_seats', 'id, mode, scope_id, section, row_label, seat_label'),
  inOrg('ticket_reservations', 'id, mode, scope_id, seat_id, pass_id, unit_no, expires_at, state'),
  inOrg('admission_units', 'id, mode, scope_id, source, pass_id, sponsor_unit_id, created_at'),
  inOrg('admission_visits', 'id, mode, scope_id, unit_id, visit_no, counted_from, counted_until'),
  inOrg(
    'membership_admission_rules',
    'id, mode, scope_id, sponsor_pass_id, visit_guest_max, period_guest_max',
  ),
  inOrg(
    'membership_allowances',
    'id, mode, scope_id, rule_id, from_ms, until_ms, issued, used, delegated',
  ),
  inOrg('admission_unit_debits', 'id, mode, scope_id, unit_id, allowance_id, quantity, created_at'),
  inOrg('admission_parties', 'id, mode, scope_id, entrant_count, included_count, entered_at'),
  inOrg('admission_party_lines', 'mode, scope_id, party_id, unit_id, ordinal, role'),
  inOrg(
    'admission_guest_movements',
    'id, mode, scope_id, unit_id, visit_id, direction, recorded_at',
  ),
  inOrg('passage_lanes', 'id, mode, scanner_id, session_id, commissioned_at, retired_at'),
];
