import type { AdmissionParty } from '../../../shared/contracts/scan-parties.ts';
import type { Grant } from '../../platform/authority.ts';
import { exists, type GrantCond, notExists, tenantSql } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { enterRow, wrote } from './occupancy/repo.ts';
import { eventPlace } from './occupancy/rules.ts';
import { partyEligibilitySql, partyGrantSql } from './repo-party-target.ts';

export interface Approval {
  id: string;
  passId: string;
  templateId: string;
  profileFirstUse: number;
  scopeId: string;
  role: 'member' | 'guest';
  consumedBy: string | null;
  guestApprovals: string;
  included: number;
  allowanceId: string | null;
  digest: string;
  expiresAt: number;
}

export function approvals(db: D1Database, actor: ScanActor, input: AdmissionParty) {
  return all<Approval>(
    db,
    `SELECT x.id,x.pass_id AS passId,p.template_id AS templateId,p.profile_first_use AS profileFirstUse,x.scope_id AS scopeId,x.role,x.consumed_by AS consumedBy,
    x.guest_approvals AS guestApprovals,x.included_count AS included,x.allowance_id AS allowanceId,
    x.plan_digest AS digest,x.expires_at AS expiresAt FROM admission_preselections x
    JOIN passes p ON p.org_id=x.org_id AND p.mode=x.mode AND p.id=x.pass_id
    WHERE x.org_id=? AND x.mode=? AND x.scope_id=? AND x.scanner_id=? AND x.session_id=?
      AND x.operation_key=? AND x.revoked_at IS NULL AND (x.id=? OR x.id IN (
      SELECT value FROM admission_preselections member, json_each(member.guest_approvals) WHERE member.id=?))
    ORDER BY x.role DESC,x.id`,
    [
      actor.orgId,
      actor.mode,
      actor.event?.id ?? actor.events?.[0]?.event.id,
      actor.scanner?.id,
      actor.scanningSession?.id,
      input.idempotencyKey,
      input.approvalId,
      input.approvalId,
    ],
  );
}

/** Each person's own current approval must still be valid. The event's two aggregate limits and
 * the exact allowance are tested before a successful scan can take a gate or consume a guest. */
export function partyChecks(member: Approval, guests: Approval[], now: number): GrantCond[] {
  const ids = [member.id, ...guests.map((s) => s.id)];
  const size = ids.length + member.included;
  return [
    tenantSql(
      `(SELECT count(*) FROM admission_preselections approval
      CROSS JOIN (SELECT ? AS at_ms) point
      JOIN passes p ON p.id=approval.pass_id AND p.org_id={org} AND p.mode={mode}
        AND p.owner_generation=approval.owner_generation AND p.credential_generation=approval.credential_generation
        AND p.lifecycle_generation=approval.lifecycle_generation AND p.status='active'
        AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0 AND (approval.role='member' OR p.profile_required=0)
      JOIN profile_relationships r ON r.id=approval.relationship_id AND r.pass_id=p.id
        AND r.relationship_generation=approval.relationship_generation AND r.ended_at IS NULL
      JOIN subject_links link ON link.id=r.subject_link_id AND link.ended_at IS NULL
      JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
      JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
        AND person.recovery_epoch=approval.recovery_epoch AND person.profile_revision=approval.profile_revision
      JOIN users u ON u.id=person.user_id AND u.id=approval.user_id AND u.status='active'
        AND u.access_revision=approval.user_access_revision
      JOIN sessions sess ON sess.id_hash=approval.session_id_hash AND sess.user_id=u.id
        AND sess.revoked_at IS NULL AND sess.client='web' AND sess.amr='oidc' AND sess.scope_org_id IS NULL
        AND sess.expires_at>point.at_ms AND sess.idle_expires_at>point.at_ms
      JOIN scan_events e ON e.id=approval.scope_id AND e.config_epoch=approval.event_generation
        AND e.archived_at IS NULL AND e.opens_at<=point.at_ms AND e.closes_at>point.at_ms
        AND ${partyGrantSql(partyEligibilitySql('e', 'p', 'point.at_ms'))}
      JOIN scanners s ON s.id=approval.scanner_id AND s.config_epoch=approval.scanner_generation
      JOIN scanning_sessions ss ON ss.id=approval.session_id AND ss.config_epoch=approval.session_generation
          AND ss.status='active'
      WHERE approval.org_id={org} AND approval.mode={mode} AND approval.scope_id=?
        AND approval.id IN (SELECT value FROM json_each(?)) AND approval.expires_at>point.at_ms
        AND approval.revoked_at IS NULL AND approval.consumed_by IS NULL
        AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id=p.id AND t.state='pending')
        AND NOT EXISTS(SELECT 1 FROM admission_allocations unit WHERE unit.pass_id=p.id AND unit.state='active')
        AND NOT EXISTS(SELECT 1 FROM admission_units existing WHERE existing.scope_id=e.id AND existing.pass_id=p.id)
        AND (approval.role='member' OR EXISTS(SELECT 1 FROM ticket_reservations t
          WHERE t.scope_id=e.id AND t.pass_id=p.id AND t.state='held' AND (t.expires_at IS NULL OR t.expires_at>point.at_ms)))
        AND EXISTS(SELECT 1 FROM auth_identities identity WHERE identity.user_id=u.id
          AND identity.provider='pocketid' AND identity.created_at<=sess.created_at))=?`,
      [now, member.scopeId, JSON.stringify(ids), ids.length],
    ),
    tenantSql(
      `(SELECT count(*) FROM admission_capacity cap WHERE cap.org_id={org} AND cap.mode={mode}
      AND cap.scope_id=? AND cap.maximum-cap.committed-cap.delegated>=?)=2`,
      [member.scopeId, size],
    ),
    ...(member.included
      ? [
          tenantSql(
            `EXISTS(SELECT 1 FROM membership_allowances allowance
      CROSS JOIN (SELECT ? AS at_ms) point
      JOIN admission_preselections approval ON approval.allowance_id=allowance.id
      WHERE allowance.org_id={org} AND allowance.mode={mode} AND allowance.scope_id=?
        AND approval.id=? AND approval.allowance_revision=allowance.revision
        AND allowance.issued-allowance.used-allowance.delegated>=? AND allowance.from_ms<=point.at_ms AND allowance.until_ms>point.at_ms)`,
            [now, member.scopeId, member.id, member.included],
          ),
        ]
      : []),
  ];
}

export const PARTY_TABLES = [
  'admission_parties',
  'admission_preselections',
  'admission_party_lines',
  'admission_units',
  'admission_visits',
  'admission_unit_debits',
];

export function writeParty(
  ctx: ServiceContext,
  actor: ScanActor,
  input: AdmissionParty,
  member: Approval,
  guests: Approval[],
  now: number,
) {
  const children = [...guests, ...Array.from({ length: member.included }, () => null)].map(
    (approval) => ({ approval, unitId: ctx.ids.id() }),
  );
  return (g: Grant, scanId: string, won: GrantCond[]) => {
    const scope = member.scopeId;
    g.assert(
      'lineage',
      [exists('admission_units', { id: scanId, scope_id: scope, pass_id: member.passId })],
      { when: won },
    );
    g.insertSelect(
      'admission_parties',
      [
        'id',
        'scope_id',
        'preselection_id',
        'scanner_id',
        'session_id',
        'operation_key',
        'entrant_count',
        'included_count',
        'plan_digest',
        'entered_at',
      ],
      [
        scanId,
        scope,
        member.id,
        actor.scanner?.id,
        actor.scanningSession?.id,
        input.idempotencyKey,
        children.length + 1,
        member.included,
        member.digest,
        now,
      ],
      { when: won },
    );
    for (const approval of [member, ...guests]) {
      g.update('admission_preselections', {
        where: {
          id: approval.id,
          pass_id: approval.passId,
          scope_id: scope,
          consumed_by: null,
          revoked_at: null,
          expires_at: gt(now),
        },
        set: { consumed_by: scanId },
        when: won,
      });
      g.assert(
        'lineage',
        [exists('admission_preselections', { id: approval.id, consumed_by: scanId })],
        { when: won },
      );
    }
    const line = (unitId: string, ordinal: number, role: string, approvalId: string | null) =>
      g.insertSelect(
        'admission_party_lines',
        ['scope_id', 'party_id', 'unit_id', 'ordinal', 'role', 'approval_id'],
        [scope, scanId, unitId, ordinal, role, approvalId],
        { when: won },
      );
    line(scanId, 1, 'member', member.id);
    for (const [index, { unitId, approval }] of children.entries()) {
      g.insertSelect(
        'admission_units',
        ['id', 'scope_id', 'source', 'pass_id', 'sponsor_unit_id', 'created_at'],
        [
          unitId,
          scope,
          approval ? 'pass' : 'included',
          approval?.passId ?? null,
          approval ? null : scanId,
          now,
        ],
        { when: won },
      );
      if (!approval)
        g.insertSelect(
          'admission_unit_debits',
          ['id', 'scope_id', 'unit_id', 'allowance_id', 'quantity', 'created_at'],
          [ctx.ids.id(), scope, unitId, member.allowanceId, 1, now],
          { when: won },
        );
      g.insertSelect(
        'admission_visits',
        ['id', 'scope_id', 'unit_id', 'visit_no', 'entry_id', 'counted_from'],
        [ctx.ids.id(), scope, unitId, 1, unitId, now],
        { when: won },
      );
      line(unitId, index + 2, approval ? 'guest' : 'included', approval?.id ?? null);
      if (approval) {
        // The parent already raised the event revision. Use the ticket's own entry witness
        // so checkout can close this visit without attributing the sponsor's scan to the guest.
        const place = eventPlace(scope);
        const passId = approval.passId;
        enterRow(g, {
          passId,
          place,
          scanId: unitId,
          now,
          dueAt: null,
          when: [...won, notExists('scan_presence', { pass_id: passId, scope: place })],
        });
        g.assert('lineage', [wrote(passId, place, unitId)], { when: won });
      }
    }
    g.assert(
      'lineage',
      [
        tenantSql(
          `(SELECT count(*) FROM admission_party_lines l
      JOIN admission_visits v ON v.unit_id=l.unit_id AND v.scope_id=l.scope_id AND v.exit_id IS NULL
      WHERE l.org_id={org} AND l.mode={mode} AND l.scope_id=? AND l.party_id=?)=?`,
          [scope, scanId, children.length + 1],
        ),
      ],
      { when: won },
    );
  };
}
