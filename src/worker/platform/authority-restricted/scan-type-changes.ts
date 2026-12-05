import type { RestrictedEntries } from './types.ts';

const APPLIED = 'org_mode.scan.device.type_applied';
const none: readonly string[] = [];

/** A type change is history (the guard trigger): only the device's answer sets the applied columns and the refused count. */
export const scanTypeChangesRestricted: RestrictedEntries = {
  columns: {
    scanner_type_changes: {
      id: none,
      scanner_id: none,
      session_id: none,
      from_type: none,
      to_type: none,
      at: none,
      actor_user_id: none,
      epoch_before: none,
      contact_before: none,
      reached_at: none,
      applied_at: [APPLIED],
      applied_ok: [APPLIED],
      applied_reason: [APPLIED],
      fallback: [APPLIED],
      refused_offline: [APPLIED],
    },
  },
};
