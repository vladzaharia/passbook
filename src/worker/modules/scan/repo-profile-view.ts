import { condCheck, exists, notExists } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import type { activeDecision } from './profile-approval.ts';
import type { Review } from './repo-profile-checks.ts';
import { receiptConditions, type ViewerReceipt } from './repo-profile-outcome.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export function viewAttempt(db: D1Database, actor: ScanActor, id: string) {
  return first<{
    passId: string;
    requestId: string;
    actorDigest: string;
    historyZoneId: string | null;
    expiresAt: number;
    state: string;
  }>(
    db,
    `SELECT a.pass_id AS passId,a.request_id AS requestId,a.actor_digest AS actorDigest,
      a.expires_at AS expiresAt,a.state,site.zone_id AS historyZoneId
 FROM profile_review_attempts a LEFT JOIN profile_review_locations site
    ON site.org_id=a.org_id AND site.mode=a.mode AND site.session_id=a.session_id
 WHERE a.id=? AND a.org_id=? AND a.mode=? AND a.scanner_id=? AND a.session_id=?`,
    [id, actor.orgId, actor.mode, actor.scanner?.id, actor.scanningSession?.id],
  );
}

export async function grantView(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Review,
  decision: Awaited<ReturnType<typeof activeDecision>>,
  v: ViewerReceipt,
  kind: 'once' | 'ongoing' | 'refresh' | 'unchanged',
  priorScanId?: string,
) {
  const now = ctx.clock.now();
  const initial = kind === 'once' || kind === 'ongoing';
  const checks = initial
    ? [condCheck('lineage', notExists('profile_viewer_receipts', { attempt_id: v.attemptId }))]
    : [];
  if (kind === 'once')
    checks.push(
      condCheck('lineage', notExists('profile_access_events', { decision_id: v.decisionId })),
    );
  const [review, staff, handoff] = receiptConditions(
    row,
    v,
    now,
    decision.digest,
    decision.fields,
    decision.once,
  );
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_view',
    target: row.passId,
    now,
    tables: [
      'profile_access_events',
      'profile_viewer_receipts',
      ...(priorScanId ? ['profile_history_views'] : []),
    ],
    checks,
  });
  if (initial) {
    g.insertSelect(
      'profile_viewer_receipts',
      [
        'id',
        'pass_id',
        'attempt_id',
        'request_id',
        'decision_id',
        'request_revision',
        'check_revision',
        'profile_revision',
        'recovery_epoch',
        'user_access_revision',
        'scanner_id',
        'session_id',
        'history_zone_id',
        'staff_id',
        'staff_auth_epoch',
        'actor_digest',
        'viewed_at',
        'expires_at',
      ],
      [
        v.id,
        v.passId,
        v.attemptId,
        v.requestId,
        v.decisionId,
        v.requestRevision,
        v.checkRevision,
        v.profileRevision,
        v.recoveryEpoch,
        v.userAccessRevision,
        v.scannerId,
        v.sessionId,
        v.historyZoneId,
        v.staffId,
        v.staffAuthEpoch,
        v.actorDigest,
        now,
        v.expiresAt,
      ],
    );
  }
  if (kind !== 'unchanged') {
    g.insertSelect(
      'profile_access_events',
      [
        'id',
        'pass_id',
        'request_id',
        'decision_id',
        'occurred_at',
        'viewer_receipt',
        'use_kind',
        'profile_revision',
      ],
      [v.viewId, v.passId, v.requestId, v.decisionId, now, v.id, kind, v.profileRevision],
    );
  }
  if (priorScanId) {
    g.insertSelect(
      'profile_history_views',
      ['id', 'pass_id', 'view_id', 'prior_scan_id', 'created_at'],
      [ctx.ids.id(), row.passId, v.viewId, priorScanId, now],
    );
  }
  // Verify the complete issued receipt in this same batch. A stale read aborts both writes.
  g.assert('lineage', [
    review,
    exists('profile_viewer_receipts', {
      id: v.id,
      decision_id: v.decisionId,
      attempt_id: v.attemptId,
      outcome: null,
      staff_id: v.staffId,
      scanner_id: v.scannerId,
      session_id: v.sessionId,
      staff_auth_epoch: v.staffAuthEpoch,
      actor_digest: v.actorDigest,
      expires_at: v.expiresAt,
    }),
  ]);
  g.assert('lineage', [handoff]);
  g.assert('staff', [staff]);
  await g.commit();
}
