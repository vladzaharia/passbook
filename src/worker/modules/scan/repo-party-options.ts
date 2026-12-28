import type { SessionAuth } from '../../platform/auth.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import type { ScanActor } from './actor.ts';
import { partyDeskSql, partyEligibilitySql, partyEventOnly } from './repo-party-target.ts';
import { scanRead, scanReadAuthority } from './repo-read-authority.ts';

export async function partyOptions(ctx: ServiceContext, session: SessionAuth) {
  const now = ctx.clock.now();
  const auth = personalSessionGuard(session, now, true);
  const rows = await all<{
    event: string;
    device: string;
    title: string;
    scopeId: string;
    scannerId: string;
    sessionId: string;
    passId: string;
    maxGuests: number;
    maxIncluded: number;
  }>(
    ctx.env.DB,
    `SELECT e.name AS event,s.name AS device,coalesce(p.display_title,t.name) AS title,
      e.id AS scopeId,s.id AS scannerId,ss.id AS sessionId,p.id AS passId,
      min(2,r.visit_guest_max) AS maxGuests,
      min(2,r.visit_guest_max,l.issued-l.used-l.delegated) AS maxIncluded
    FROM test_people person JOIN subject_links link ON link.test_person_id=person.id AND link.ended_at IS NULL
    JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
    JOIN profile_relationships rel ON rel.subject_link_id=link.id AND rel.ended_at IS NULL
    JOIN passes p ON p.id=rel.pass_id AND p.owner_generation=rel.owner_generation
      AND p.org_id=person.org_id AND p.mode='test' AND p.status='active' AND p.deleted_at IS NULL
      AND p.removed_at IS NULL AND p.test_data_quarantined=0
    JOIN templates t ON t.id=p.template_id
    JOIN membership_admission_rules r ON r.sponsor_pass_id=p.id
    JOIN membership_allowances l ON l.rule_id=r.id AND l.from_ms<=? AND l.until_ms>?
    JOIN scan_events e ON e.id=r.scope_id AND e.archived_at IS NULL AND e.opens_at<=? AND e.closes_at>?
    JOIN scanning_sessions ss ON ss.org_id=p.org_id AND ss.mode=p.mode AND ss.status='active'
      AND ${partyEventOnly('e')}
    JOIN scanning_devices d ON d.session_id=ss.id
    JOIN scanners s ON s.id=d.scanner_id AND s.org_id=p.org_id AND s.mode=p.mode
      AND s.device_role='scan' AND s.revoked_at IS NULL AND s.expires_at>?
    WHERE person.user_id=? AND person.status='active' AND r.visit_guest_max>0
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
      AND (SELECT count(*) FROM profile_relationships x WHERE x.pass_id=p.id AND x.ended_at IS NULL)=1
      AND NOT EXISTS (SELECT 1 FROM admission_units u WHERE u.scope_id=e.id AND u.pass_id=p.id)
      AND ${partyDeskSql('ss', 'd', 's')} AND ${partyEligibilitySql('e', 'p')}
      AND ${auth.sql} ORDER BY e.opens_at,s.name,p.id LIMIT 30`,
    [now, now, now, now, now, session.userId, now, ...auth.params],
  );
  return rows.map((row) => ({ ...row, operationKey: ctx.ids.ordered() }));
}

export async function pendingParty(db: D1Database, actor: ScanActor, passId: string, now: number) {
  const guard = scanReadAuthority(actor, { now });
  const row = await scanRead(
    db,
    guard,
    `SELECT x.id AS approvalId,operation_key AS idempotencyKey,
      1+included_count+json_array_length(guest_approvals) AS admitted,included_count AS included,
      count(*) OVER () AS matches FROM ${guard.rows} admission_preselections x
      WHERE ${guard.present} AND ${guard.tenantOnce('x', 'admission_preselections')} AND x.scanner_id=? AND x.session_id=? AND x.scope_id=?
        AND x.pass_id=? AND x.role='member' AND x.expires_at>? AND x.revoked_at IS NULL AND x.consumed_by IS NULL
      LIMIT 1`,
    [
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.event?.id ?? actor.events?.[0]?.event.id,
      passId,
      now,
    ],
  ).first<{
    approvalId: string;
    idempotencyKey: string;
    admitted: number;
    included: number;
    matches: number;
  }>();
  if (row?.matches !== 1) return null;
  const { approvalId, idempotencyKey, admitted, included } = row;
  return { approvalId, idempotencyKey, admitted, included };
}
