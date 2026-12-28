import { all } from '../../platform/db.ts';
import type { ScanActor } from './actor.ts';
import type { ViewerReceipt } from './repo-profile-outcome.ts';

// The signed-in reviewer’s location was fixed at display. Later session moves cannot relabel visits.
// A decision is immutable and pins exactly one beneficiary, pass, recipient, policy and purpose.
export function earlierVisits(
  db: D1Database,
  actor: ScanActor,
  view: ViewerReceipt,
  cutoff: number,
) {
  return all<{ scanId: string; revision: number }>(
    db,
    `SELECT o.scan_id AS scanId,e.profile_revision AS revision
  FROM profile_observations o
  JOIN scans s ON s.id=o.scan_id AND s.org_id=o.org_id AND s.mode=o.mode AND s.pass_id=o.pass_id
    AND s.state='done' AND s.outcome='ok' AND s.undone_by IS NULL AND s.action_kind='check_in'
  JOIN profile_access_events e ON e.id=o.view_id AND e.org_id=o.org_id AND e.mode=o.mode AND e.pass_id=o.pass_id
  JOIN profile_viewer_receipts v ON v.id=e.viewer_receipt AND v.outcome='matched'
  WHERE o.org_id=? AND o.mode=? AND o.pass_id=? AND o.created_at>?
    AND v.history_zone_id=? AND e.request_id=? AND e.decision_id=?
    AND v.recovery_epoch=? AND v.user_access_revision=? AND v.check_revision=?
  ORDER BY o.created_at DESC,o.rowid DESC LIMIT 8`,
    [
      actor.orgId,
      actor.mode,
      view.passId,
      cutoff,
      view.historyZoneId,
      view.requestId,
      view.decisionId,
      view.recoveryEpoch,
      view.userAccessRevision,
      view.checkRevision,
    ],
  );
}
