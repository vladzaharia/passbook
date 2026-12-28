import type { GuestInvite } from '../../../shared/contracts/scan-parties.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import { eventMatchSql } from './repo-event-match.ts';
import { walletSnapshotPredicateSql } from './repo-wallet-snapshot.ts';

/** A party line must meet the same event filter and current Wallet validity as a solo entry. */
export function partyEligibilitySql(
  event: 'e' | 'event',
  pass: 'p' | 'paid' | 'pass',
  nowSql: '?' | 'point.at_ms' = '?',
) {
  return `EXISTS(SELECT 1 FROM scan_event_templates et WHERE et.event_id=${event}.id AND et.template_id=${pass}.template_id)
    AND ${eventMatchSql(event, pass)}
    AND ${walletSnapshotPredicateSql({ passAlias: pass, nowSql })}`;
}

export interface Target {
  orgId: string;
  event: string;
  device: string;
  relationshipId: string;
  relationshipGeneration: number;
  ownerGeneration: number;
  credentialGeneration: number;
  lifecycleGeneration: number;
  profileRevision: number;
  recoveryEpoch: number;
  userAccessRevision: number;
  scannerGeneration: number;
  sessionGeneration: number;
  eventGeneration: number;
  allowanceId: string | null;
  allowanceRevision: number | null;
  remaining: number;
  visitLimit: number;
  places: number;
  arrivals: number;
  closesAt: number;
}

// Match effectiveSessionSettings: the device overrides the session per key.
export function partyDeskSql(
  session: 'ss' | 'site',
  device: 'd' | 'sd' | 'device',
  scanner: 's' | 'scanner',
) {
  const settings = `json_patch(${session}.settings,${device}.overrides)`;
  return `${scanner}.kind='device'
    AND json_extract(${settings},'$.flow')='choose'
    AND json_type(${settings},'$.staffSignIn')='true'
    AND (json_type(${settings},'$.direction') IS NULL OR json_extract(${settings},'$.direction') IN ('in','both'))`;
}

// The scanner normalizes both wire formats to one event. Mixed scopes cannot host a party.
export function partyEventOnly(event: 'a' | 'e') {
  return `((json_extract(ss.accepts,'$.eventId')=${event}.id AND json_type(ss.accepts,'$.eventIds') IS NULL)
    OR (json_type(ss.accepts,'$.eventId') IS NULL AND json_array_length(ss.accepts,'$.eventIds')=1
      AND json_extract(ss.accepts,'$.eventIds[0]')=${event}.id))
    AND (json_type(ss.accepts,'$.templateIds') IS NULL OR
      (json_type(ss.accepts,'$.templateIds')='array' AND json_array_length(ss.accepts,'$.templateIds')=0))`;
}

const targetScope = (sponsor: boolean) => `FROM admission_scopes a
  JOIN scan_events e ON e.id=a.id AND e.org_id=a.org_id AND e.mode=a.mode AND e.archived_at IS NULL
  JOIN scanners s ON s.org_id=a.org_id AND s.mode=a.mode AND s.device_role='scan'
    AND s.revoked_at IS NULL AND s.expires_at>?
  JOIN scanning_devices sd ON sd.scanner_id=s.id
  JOIN scanning_sessions ss ON ss.id=sd.session_id AND ss.org_id=a.org_id AND ss.mode=a.mode AND ss.status='active'
  JOIN passes p ON p.org_id=a.org_id AND p.mode=a.mode
    AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.status='active'
    ${sponsor ? '' : 'AND p.profile_required=0'}
    AND p.test_data_quarantined=0
    AND ${partyEligibilitySql('e', 'p')}
  JOIN profile_relationships r ON r.org_id=p.org_id AND r.mode=p.mode AND r.pass_id=p.id
    AND r.owner_generation=p.owner_generation AND r.ended_at IS NULL
  JOIN subject_links link ON link.id=r.subject_link_id AND link.subject_id=r.subject_id AND link.ended_at IS NULL
  JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
  JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
  JOIN users u ON u.id=person.user_id AND u.status='active'
  JOIN admission_capacity places ON places.scope_id=a.id AND places.dimension='places'
  JOIN admission_capacity arrivals ON arrivals.scope_id=a.id AND arrivals.dimension='arrivals'
  LEFT JOIN membership_admission_rules rule ON rule.scope_id=a.id AND rule.sponsor_pass_id=p.id
  LEFT JOIN membership_allowances allowance ON allowance.rule_id=rule.id AND allowance.from_ms<=? AND allowance.until_ms>?
  WHERE a.id=? AND a.mode='test' AND a.opens_at<=? AND a.closes_at>? AND s.id=? AND ss.id=? AND p.id=? AND u.id=?
    AND ${partyEventOnly('a')}
    AND NOT EXISTS(SELECT 1 FROM admission_units existing WHERE existing.scope_id=a.id AND existing.pass_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
    AND (SELECT count(*) FROM profile_relationships x WHERE x.pass_id=p.id AND x.ended_at IS NULL)=1`;

// The grant compiler requires each joined tenant column to match the authority markers.
export function partyGrantSql(sql: string) {
  return sql.replace(/=\w+\.org_id/g, '={org}').replace(/=\w+\.mode/g, '={mode}');
}

const grantScope = (sponsor: boolean) =>
  partyGrantSql(targetScope(sponsor))
    .replace("a.mode='test'", 'a.mode={mode}')
    .replace(/\ba\b/g, 'scopeRow');

function targetParams(input: GuestInvite, now: number) {
  return [
    now,
    now,
    now,
    now,
    input.scopeId,
    now,
    now,
    input.scannerId,
    input.sessionId,
    input.passId,
    input.expectedUserId,
  ];
}

export async function preselectionTarget(
  db: D1Database,
  session: SessionAuth,
  input: GuestInvite,
  now: number,
  sponsor: boolean,
) {
  const guard = personalSessionGuard(session, now, true);
  return first<Target>(
    db,
    `SELECT a.org_id AS orgId,e.name AS event,s.name AS device,
    r.id AS relationshipId,r.relationship_generation AS relationshipGeneration,
    p.owner_generation AS ownerGeneration,p.credential_generation AS credentialGeneration,p.lifecycle_generation AS lifecycleGeneration,
    person.profile_revision AS profileRevision,person.recovery_epoch AS recoveryEpoch,u.access_revision AS userAccessRevision,
    s.config_epoch AS scannerGeneration,ss.config_epoch AS sessionGeneration,e.config_epoch AS eventGeneration,
    allowance.id AS allowanceId,allowance.revision AS allowanceRevision,
    COALESCE(allowance.issued-allowance.used-allowance.delegated,0) AS remaining,rule.visit_guest_max AS visitLimit,
    places.maximum-places.committed-places.delegated AS places,arrivals.maximum-arrivals.committed-arrivals.delegated AS arrivals,
    a.closes_at AS closesAt ${targetScope(sponsor)} AND ${partyDeskSql('ss', 'sd', 's')} AND ${guard.sql}`,
    [...targetParams(input, now), ...guard.params],
  );
}

export function participantChecks(
  session: SessionAuth,
  input: GuestInvite,
  target: Target,
  now: number,
  sponsor: boolean,
) {
  const auth = personalSessionGuard(session, now, true);
  return [
    rawCheck('actor', auth.sql, auth.params),
    // Keep desk settings out of the deep eligibility predicate to stay within D1's expression limit.
    tenantCheck(
      'config',
      `EXISTS(SELECT 1 FROM scanning_devices sd
      JOIN scanning_sessions ss ON ss.id=sd.session_id AND ss.org_id={org} AND ss.mode={mode}
      JOIN scanners s ON s.id=sd.scanner_id AND s.org_id={org} AND s.mode={mode}
      WHERE sd.org_id={org} AND sd.mode={mode} AND sd.scanner_id=? AND sd.session_id=?
        AND ${partyDeskSql('ss', 'sd', 's')})`,
      [input.scannerId, input.sessionId],
    ),
    tenantCheck(
      'lineage',
      `EXISTS (SELECT 1 ${grantScope(sponsor)}
        AND scopeRow.org_id={org} AND scopeRow.mode={mode} AND r.id=? AND r.relationship_generation=?
        AND p.owner_generation=? AND p.credential_generation=? AND p.lifecycle_generation=?
        AND person.profile_revision=? AND person.recovery_epoch=? AND u.access_revision=?
        AND s.config_epoch=? AND ss.config_epoch=? AND e.config_epoch=?
        AND allowance.id IS ? AND allowance.revision IS ?)`,
      [
        ...targetParams(input, now),
        target.relationshipId,
        target.relationshipGeneration,
        target.ownerGeneration,
        target.credentialGeneration,
        target.lifecycleGeneration,
        target.profileRevision,
        target.recoveryEpoch,
        target.userAccessRevision,
        target.scannerGeneration,
        target.sessionGeneration,
        target.eventGeneration,
        target.allowanceId,
        target.allowanceRevision,
      ],
    ),
  ];
}
