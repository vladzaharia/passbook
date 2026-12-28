import { afterRead } from '../../platform/authority-after.ts';
import { condCheck, exists, notExists, tenantSql } from '../../platform/authority-cond.ts';
import { all, type SqlValue } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { offerWindowMs } from '../people/first-use.ts';
import { delegatedUntilSql, scopedDelegatedUntilSql } from '../people/repo-delegation-sql.ts';
import type { ScanActor } from './actor.ts';
import type { activeDecision } from './profile-approval.ts';
import {
  currentReviewCondition,
  optionalScope,
  type Review,
  reviewFields,
} from './repo-profile-checks.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export interface OptionalReview extends Review {
  scanAt: number;
  viewId: string | null;
  actorDigest: string | null;
  expiresAt: number | null;
  viewedRevision: number | null;
}

// The only usable reference is the winning visit itself. A later encounter on that device,
// even for another pass, closes this window. An optional decision never supplies admission.
// currentReviewCondition pins the full relationship immediately before the grant's visit check.
// Keep the second assertion's join tree shallow for D1's expression depth limit.
const grantScope = `FROM passes p
  JOIN pass_profile_policy_epochs e ON e.pass_id=p.id
  JOIN profile_requests req ON req.id=? AND req.pass_id=p.id
  JOIN pass_profile_policies pin ON pin.id=req.pass_policy_id AND pin.required=0
  JOIN profile_relationships r ON r.id=req.relationship_id
  JOIN test_people person ON person.id=?
  JOIN users u ON u.id=person.user_id
  JOIN profile_decisions d ON d.id=? AND d.request_id=req.id
  JOIN profile_checks c ON c.subject_id=r.subject_id AND c.family_id=pin.family_id
    AND c.action=pin.action AND c.recipient_id=json_extract(pin.terms_json,'$.recipientId')
    AND c.org_id={org} AND c.mode={mode}
  JOIN scans v ON v.pass_id=p.id
  WHERE p.org_id={org} AND p.mode={mode} AND p.id=?`;

function visit(scoped: boolean) {
  const scope = scoped ? grantScope : optionalScope;
  const delegation = scoped ? scopedDelegatedUntilSql : delegatedUntilSql;
  const tenant = scoped ? 'org_id={org}' : 'org_id=p.org_id';
  const mode = scoped ? 'mode={mode}' : 'mode=p.mode';
  return `${scope}
  AND (req.state='approved' AND req.relationship_id=r.id AND req.relationship_generation=r.relationship_generation
  AND c.revision>=d.check_revision AND d.request_revision=req.revision AND d.return_attempt IS NULL
  AND d.session_id_hash IS NOT NULL AND d.created_at+1000*json_extract(pin.terms_json,'$.durationSeconds')>?
  AND (d.delegation_id IS NULL OR (${delegation})>?)
  AND json_extract(pin.terms_json,'$.purpose')='day_pass_eligibility'
  AND json_extract(pin.terms_json,'$.channel')='staff_view'
  AND json_extract(pin.terms_json,'$.assurance')='self'
  AND json_extract(pin.terms_json,'$.history')='none'
  AND json_extract(pin.terms_json,'$.audienceId') IN ('staff','front-desk',?,?))
  AND ((v.id=? AND v.${tenant} AND v.${mode}
    AND v.pass_id=p.id AND v.scanner_id=? AND v.session_id=? AND v.staff_id=? AND v.event_id IS ?
    AND v.actor_type='scanner' AND v.actor_id=? AND v.state='done' AND v.outcome='ok'
    AND v.action_kind='check_in' AND v.direction IS NOT 'out' AND v.undone_by IS NULL
    ) AND (v.group_id IS NULL AND v.via IS NULL AND v.approved_by IS NULL AND v.override_of IS NULL
    AND v.offline=0 AND v.method IN ('camera','wedge','nfc') AND v.at>=? AND v.at>? AND v.at<=?
    AND abs(v.client_ts-v.at)<${offerWindowMs} AND v.at>=d.created_at)
    AND NOT EXISTS (SELECT 1 FROM scan_quarantine_exclusions ex WHERE ex.scan_id=v.id)
    AND NOT EXISTS (SELECT 1 FROM scans newer WHERE newer.${tenant} AND newer.${mode}
      AND newer.scanner_id=v.scanner_id AND (newer.at>v.at OR (newer.at=v.at AND newer.rowid>v.rowid)))
    AND (pin.ask_at='when_added' OR EXISTS (SELECT 1 FROM profile_first_uses mark
      WHERE mark.${tenant} AND mark.${mode} AND mark.request_id=req.id AND mark.pass_id=p.id
      AND mark.cancelled_at IS NULL AND (mark.decision_id=d.id OR (mark.decision_id IS NULL AND mark.scan_id<>v.id))
      AND mark.owner_generation=p.owner_generation AND mark.policy_epoch=e.epoch
      AND mark.relationship_id=r.id AND mark.relationship_generation=r.relationship_generation
      AND mark.credential_generation=p.credential_generation AND mark.lifecycle_generation=p.lifecycle_generation
      AND mark.user_access_revision=u.access_revision AND mark.recovery_epoch=person.recovery_epoch))
    AND (json_extract(pin.terms_json,'$.use')='ongoing' OR (
      NOT EXISTS (SELECT 1 FROM scans earlier WHERE earlier.${tenant} AND earlier.${mode}
        AND earlier.pass_id=p.id AND earlier.action_kind='check_in' AND earlier.outcome='ok'
        AND earlier.direction IS NOT 'out' AND earlier.at>=d.created_at
        AND (earlier.at<v.at OR (earlier.at=v.at AND earlier.rowid<v.rowid)))
      AND EXISTS (SELECT 1 FROM sessions customer WHERE customer.id_hash=d.session_id_hash
        AND customer.user_id=d.actor_user_id AND customer.amr='oidc' AND customer.client='web'
        AND customer.scope_org_id IS NULL AND customer.revoked_at IS NULL
        AND customer.expires_at>? AND customer.idle_expires_at>?
        AND EXISTS (SELECT 1 FROM auth_identities identity WHERE identity.user_id=d.actor_user_id
          AND identity.provider='pocketid' AND identity.created_at<=customer.created_at))))
  )`;
}

function args(actor: ScanActor, scanId: string, now: number): SqlValue[] {
  return [
    now,
    now,
    actor.staff?.role === 'manager' ? 'manager' : null,
    `session/${actor.scanningSession?.id}`,
    scanId,
    actor.scanner?.id,
    actor.scanningSession?.id,
    actor.staff?.id,
    actor.event?.id ?? null,
    actor.actor.id,
    actor.scanner?.staffSince,
    now - offerWindowMs,
    now,
    now,
    now,
  ];
}

export function optionalOfferRead(actor: ScanActor, scanId: string, now: number) {
  return afterRead(
    `SELECT 1 AS available ${visit(false)}
     AND NOT EXISTS (SELECT 1 FROM profile_access_events ev WHERE ev.optional_scan_id=v.id OR
        (ev.decision_id=d.id AND ev.use_kind='once')) LIMIT 2`,
    [actor.orgId, actor.mode, ...args(actor, scanId, now)],
  );
}

export async function optionalReview(
  db: D1Database,
  actor: ScanActor,
  scanId: string,
  now: number,
) {
  const rows = await all<OptionalReview>(
    db,
    `${reviewFields},
    v.at AS scanAt,
    (SELECT id FROM profile_access_events WHERE optional_scan_id=v.id AND org_id=v.org_id AND mode=v.mode) AS viewId,
    (SELECT optional_actor_digest FROM profile_access_events WHERE optional_scan_id=v.id AND org_id=v.org_id AND mode=v.mode) AS actorDigest,
    (SELECT optional_expires_at FROM profile_access_events WHERE optional_scan_id=v.id AND org_id=v.org_id AND mode=v.mode) AS expiresAt,
    (SELECT profile_revision FROM profile_access_events WHERE optional_scan_id=v.id AND org_id=v.org_id AND mode=v.mode) AS viewedRevision
    ${visit(false)} LIMIT 2`,
    [actor.scanningSession?.id, actor.orgId, actor.mode, ...args(actor, scanId, now)],
  );
  return rows.length === 1 ? rows[0] : null;
}

export async function grantOptional(
  ctx: ServiceContext,
  actor: ScanActor,
  row: OptionalReview,
  decision: Awaited<ReturnType<typeof activeDecision>>,
  scanId: string,
  actorDigest: string,
  id: string,
  expiresAt: number,
) {
  const now = ctx.clock.now();
  const proof = {
    id,
    pass_id: row.passId,
    request_id: row.requestId,
    decision_id: row.decisionId,
    optional_scan_id: scanId,
    optional_actor_digest: actorDigest,
    optional_expires_at: expiresAt,
    profile_revision: row.profileRevision,
  };
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_view',
    now,
    target: row.passId,
    tables: ['profile_access_events'],
    checks: [
      ...(row.viewId
        ? [condCheck('lineage', exists('profile_access_events', proof))]
        : [
            condCheck('lineage', notExists('profile_access_events', { optional_scan_id: scanId })),
            ...(decision.once
              ? [
                  condCheck(
                    'lineage',
                    notExists('profile_access_events', { decision_id: row.decisionId }),
                  ),
                ]
              : []),
          ]),
    ],
  });
  // Keep the full visit proof in this batch, separate from the scanner grant's depth.
  g.assert('lineage', [currentReviewCondition(row, false)]);
  g.assert('lineage', [
    tenantSql(
      `EXISTS(SELECT 1 ${visit(true)}
        AND d.notice_digest=?)`,
      [
        row.requestId,
        row.profileId,
        row.decisionId,
        row.passId,
        ...args(actor, scanId, now),
        decision.digest,
      ],
    ),
  ]);
  g.assert('lineage', [
    tenantSql(
      `(SELECT json_group_array(json_array(output,field_version,assurance))
        FROM (SELECT f.output,f.field_version,f.assurance FROM profile_grant_fields f
          WHERE f.org_id={org} AND f.mode={mode} AND f.pass_id=? AND f.request_id=? AND f.decision_id=?
          ORDER BY f.output))=?`,
      [
        row.passId,
        row.requestId,
        row.decisionId,
        JSON.stringify(decision.fields.map((f) => [f.output, f.version, f.assurance])),
      ],
    ),
  ]);
  if (!row.viewId) {
    g.insertSelect(
      'profile_access_events',
      [...Object.keys(proof), 'occurred_at', 'use_kind'],
      [...Object.values(proof), now, decision.once ? 'once' : 'ongoing'],
    );
    g.assert('lineage', [exists('profile_access_events', proof)]);
  }
  await g.commit();
}
