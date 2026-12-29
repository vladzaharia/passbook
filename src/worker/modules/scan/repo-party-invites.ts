import type { AdmissionPreview, GuestInvite } from '../../../shared/contracts/scan-parties.ts';
import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import {
  participantChecks,
  partyDeskSql,
  partyEligibilitySql,
  partyGrantSql,
  type Target,
} from './repo-party-target.ts';

export interface GuestProof {
  id: string;
  tokenHash: string;
  expiresAt: number;
}

export async function issueInvite(
  ctx: ServiceContext,
  session: SessionAuth,
  input: GuestInvite,
  target: Target,
  invite: GuestProof,
) {
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org_mode.profile.party_invite',
    target: input.passId,
    tables: ['admission_guest_invites'],
    principal: {
      kind: 'profile',
      userId: session.userId,
      sessionIdHash: session.sessionId,
      orgId: target.orgId,
      mode: 'test',
      passId: input.passId,
      ownerGeneration: target.ownerGeneration,
      admission: {
        relationshipId: target.relationshipId,
        generation: target.relationshipGeneration,
        approvalId: invite.id,
      },
    },
    checks: [
      ...participantChecks(session, input, target, now, true),
      tenantCheck(
        'lineage',
        `NOT EXISTS(SELECT 1 FROM admission_guest_invites existing
        WHERE existing.org_id={org} AND existing.mode={mode} AND existing.scope_id=?
          AND existing.scanner_id=? AND existing.session_id=? AND existing.operation_key=? AND existing.slot=?)`,
        [input.scopeId, input.scannerId, input.sessionId, input.operationKey, input.slot ?? 1],
      ),
      ...(input.slot === 2
        ? [
            tenantCheck(
              'lineage',
              `EXISTS(SELECT 1 FROM admission_guest_invites firstInvite
        JOIN admission_preselections guest ON guest.invite_id=firstInvite.id AND guest.org_id={org} AND guest.mode={mode}
          AND guest.role='guest' AND guest.revoked_at IS NULL AND guest.consumed_by IS NULL AND guest.expires_at>?
        WHERE firstInvite.org_id={org} AND firstInvite.mode={mode} AND firstInvite.slot=1
          AND firstInvite.scope_id=? AND firstInvite.scanner_id=? AND firstInvite.session_id=?
          AND firstInvite.pass_id=? AND firstInvite.user_id=? AND firstInvite.session_id_hash=?
          AND firstInvite.operation_key=? AND firstInvite.expires_at>?)`,
              [
                now,
                input.scopeId,
                input.scannerId,
                input.sessionId,
                input.passId,
                session.userId,
                session.sessionId,
                input.operationKey,
                now,
              ],
            ),
          ]
        : []),
    ],
  });
  g.insertSelect(
    'admission_guest_invites',
    [
      'id',
      'scope_id',
      'scanner_id',
      'session_id',
      'pass_id',
      'user_id',
      'session_id_hash',
      'relationship_id',
      'relationship_generation',
      'owner_generation',
      'credential_generation',
      'lifecycle_generation',
      'profile_revision',
      'recovery_epoch',
      'user_access_revision',
      'scanner_generation',
      'session_generation',
      'event_generation',
      'operation_key',
      'slot',
      'token_hash',
      'created_at',
      'expires_at',
    ],
    [
      invite.id,
      input.scopeId,
      input.scannerId,
      input.sessionId,
      input.passId,
      session.userId,
      session.sessionId,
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
      input.operationKey,
      input.slot ?? 1,
      invite.tokenHash,
      now,
      invite.expiresAt,
    ],
  );
  await g.commit();
}

const activeInvite = `FROM admission_guest_invites invite
  JOIN passes member ON member.id=invite.pass_id AND member.owner_generation=invite.owner_generation
    AND member.credential_generation=invite.credential_generation AND member.lifecycle_generation=invite.lifecycle_generation
    AND member.status='active' AND member.deleted_at IS NULL
    AND member.removed_at IS NULL AND member.test_data_quarantined=0
  JOIN profile_relationships rel ON rel.id=invite.relationship_id AND rel.pass_id=member.id
    AND rel.relationship_generation=invite.relationship_generation AND rel.ended_at IS NULL
  JOIN subject_links link ON link.id=rel.subject_link_id AND link.ended_at IS NULL
  JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
  JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
    AND person.profile_revision=invite.profile_revision AND person.recovery_epoch=invite.recovery_epoch
  JOIN users owner ON owner.id=person.user_id AND owner.id=invite.user_id AND owner.status='active'
    AND owner.access_revision=invite.user_access_revision
  JOIN sessions auth ON auth.id_hash=invite.session_id_hash AND auth.user_id=owner.id AND auth.revoked_at IS NULL
    AND auth.client='web' AND auth.amr='oidc' AND auth.scope_org_id IS NULL
    AND auth.expires_at>? AND auth.idle_expires_at>? AND auth.auth_time BETWEEN ? AND ?
  JOIN scan_events event ON event.id=invite.scope_id AND event.config_epoch=invite.event_generation
    AND event.archived_at IS NULL AND event.opens_at<=? AND event.closes_at>?
  JOIN scanning_sessions site ON site.id=invite.session_id AND site.config_epoch=invite.session_generation AND site.status='active'
  JOIN scanners scanner ON scanner.id=invite.scanner_id AND scanner.config_epoch=invite.scanner_generation
    AND scanner.device_role='scan' AND scanner.revoked_at IS NULL AND scanner.expires_at>?
  JOIN scanning_devices device ON device.scanner_id=scanner.id AND device.session_id=site.id
    AND ${partyDeskSql('site', 'device', 'scanner')}
`;
const activeCondition = `WHERE invite.expires_at>? AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer
    WHERE transfer.pass_id=member.id AND transfer.state='pending')
    AND NOT EXISTS(SELECT 1 FROM admission_units occupied WHERE occupied.pass_id=member.id AND occupied.scope_id=event.id)
    AND EXISTS(SELECT 1 FROM auth_identities login WHERE login.user_id=owner.id AND login.provider='pocketid'
      AND login.created_at<=auth.created_at)`;
const times = (now: number) => [now, now, now - STEP_UP_SECONDS * 1000, now, now, now, now, now];
const unused = `AND NOT EXISTS(SELECT 1 FROM admission_preselections used WHERE used.invite_id=invite.id)`;

export function guestProof(
  db: D1Database,
  input: Extract<AdmissionPreview, { role: 'guest' }>,
  tokenHash: string,
  now: number,
) {
  return first<GuestProof>(
    db,
    `SELECT invite.id,invite.token_hash AS tokenHash,invite.expires_at AS expiresAt
    ${activeInvite} ${activeCondition} ${unused} AND invite.token_hash=? AND invite.scope_id=? AND invite.scanner_id=? AND invite.session_id=?
    AND invite.operation_key=? AND invite.pass_id<>? AND invite.user_id<>?
    AND EXISTS(SELECT 1 FROM ticket_reservations ticket WHERE ticket.org_id=invite.org_id AND ticket.mode=invite.mode
      AND ticket.scope_id=invite.scope_id AND ticket.pass_id=? AND ticket.state='held' AND (ticket.expires_at IS NULL OR ticket.expires_at>?))`,
    [
      ...times(now),
      tokenHash,
      input.scopeId,
      input.scannerId,
      input.sessionId,
      input.operationKey,
      input.passId,
      input.expectedUserId,
      input.passId,
      now,
    ],
  );
}

// Both preview and confirmation must reject a ticket that has since moved to someone else.
export const currentGuest = `EXISTS(SELECT 1 FROM ticket_reservations ticket
  JOIN passes paid ON paid.id=ticket.pass_id AND paid.org_id=guest.org_id AND paid.mode=guest.mode
    AND paid.owner_generation=guest.owner_generation AND paid.credential_generation=guest.credential_generation
    AND paid.lifecycle_generation=guest.lifecycle_generation AND paid.status='active' AND paid.deleted_at IS NULL
    AND paid.removed_at IS NULL AND paid.test_data_quarantined=0 AND paid.profile_required=0
  JOIN scan_events event ON event.id=ticket.scope_id AND event.org_id=ticket.org_id AND event.mode=ticket.mode
    AND ${partyEligibilitySql('event', 'paid')}
  JOIN profile_relationships rel ON rel.id=guest.relationship_id AND rel.pass_id=paid.id
    AND rel.relationship_generation=guest.relationship_generation AND rel.ended_at IS NULL
  WHERE ticket.org_id=guest.org_id AND ticket.mode=guest.mode AND ticket.scope_id=guest.scope_id AND ticket.pass_id=guest.pass_id
    AND ticket.state='held' AND (ticket.expires_at IS NULL OR ticket.expires_at>?)
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=paid.id AND transfer.state='pending')
    AND NOT EXISTS(SELECT 1 FROM admission_units occupied WHERE occupied.pass_id=paid.id AND occupied.scope_id=guest.scope_id))`;

export function guestChecks(
  input: AdmissionPreview,
  proof: GuestProof | null,
  guests: { id: string }[],
  now: number,
) {
  if (input.role === 'guest' && proof)
    return [
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 ${activeInvite} ${activeCondition} ${unused}
    AND invite.org_id={org} AND invite.mode={mode} AND invite.id=? AND invite.token_hash=? AND invite.scope_id=?
    AND invite.scanner_id=? AND invite.session_id=? AND invite.operation_key=? AND invite.user_id<>?
    AND EXISTS(SELECT 1 FROM ticket_reservations ticket WHERE ticket.org_id={org} AND ticket.mode={mode}
      AND ticket.scope_id=invite.scope_id AND ticket.pass_id=? AND ticket.state='held' AND (ticket.expires_at IS NULL OR ticket.expires_at>?)))`,
        [
          ...times(now),
          proof.id,
          proof.tokenHash,
          input.scopeId,
          input.scannerId,
          input.sessionId,
          input.operationKey,
          input.expectedUserId,
          input.passId,
          now,
        ],
      ),
    ];
  if (!guests.length) return [];
  return [
    tenantCheck(
      'lineage',
      `(SELECT count(*) FROM admission_preselections guest JOIN admission_guest_invites invite
    ON invite.id=guest.invite_id AND invite.org_id={org} AND invite.mode={mode}
    WHERE guest.org_id={org} AND guest.mode={mode} AND guest.scope_id=? AND guest.operation_key=?
      AND guest.scanner_id=? AND guest.session_id=? AND invite.pass_id=? AND invite.user_id=?
      AND guest.id IN (SELECT value FROM json_each(?)) AND guest.revoked_at IS NULL AND guest.consumed_by IS NULL
      AND guest.expires_at>? AND ${partyGrantSql(currentGuest)})=?`,
      [
        input.scopeId,
        input.operationKey,
        input.scannerId,
        input.sessionId,
        input.passId,
        input.expectedUserId,
        JSON.stringify(guests.map((g) => g.id)),
        now,
        now,
        now,
        guests.length,
      ],
    ),
  ];
}

export function guestStatus(db: D1Database, session: SessionAuth, id: string, now: number) {
  const guard = personalSessionGuard(session, now, true);
  return first<{ approvalId: string | null; expiresAt: number }>(
    db,
    `SELECT guest.id AS approvalId,guest.expires_at AS expiresAt
    ${activeInvite} LEFT JOIN admission_preselections guest ON guest.invite_id=invite.id
    ${activeCondition} AND invite.id=? AND invite.user_id=? AND invite.session_id_hash=?
    AND (guest.id IS NULL OR (guest.revoked_at IS NULL AND guest.consumed_by IS NULL AND guest.expires_at>? AND ${currentGuest}))
    AND ${guard.sql}`,
    [...times(now), id, session.userId, session.sessionId, now, now, now, ...guard.params],
  );
}

export function guestOptions(db: D1Database, session: SessionAuth, tokenHash: string, now: number) {
  const guard = personalSessionGuard(session, now, true);
  return all<{
    event: string;
    device: string;
    title: string;
    passId: string;
    scopeId: string;
    scannerId: string;
    sessionId: string;
    operationKey: string;
  }>(
    db,
    `SELECT event.name AS event,scanner.name AS device,coalesce(pass.display_title,template.name) AS title,
      pass.id AS passId,invite.scope_id AS scopeId,invite.scanner_id AS scannerId,invite.session_id AS sessionId,
      invite.operation_key AS operationKey
    ${activeInvite}
    JOIN ticket_reservations ticket ON ticket.scope_id=invite.scope_id AND ticket.org_id=invite.org_id
      AND ticket.mode=invite.mode AND ticket.state='held' AND (ticket.expires_at IS NULL OR ticket.expires_at>?)
    JOIN passes pass ON pass.id=ticket.pass_id AND pass.id<>member.id AND pass.org_id=invite.org_id AND pass.mode=invite.mode
      AND pass.status='active' AND pass.deleted_at IS NULL AND pass.removed_at IS NULL AND pass.profile_required=0
      AND pass.test_data_quarantined=0
    JOIN templates template ON template.id=pass.template_id
    JOIN profile_relationships guest ON guest.pass_id=pass.id AND guest.owner_generation=pass.owner_generation AND guest.ended_at IS NULL
    JOIN subject_links memberLink ON memberLink.id=guest.subject_link_id AND memberLink.ended_at IS NULL
    JOIN credential_subjects guestSubject ON guestSubject.id=memberLink.subject_id AND guestSubject.status='active'
    JOIN test_people guestPerson ON guestPerson.id=memberLink.test_person_id AND guestPerson.status='active' AND guestPerson.user_id=?
    ${activeCondition} ${unused} AND invite.token_hash=? AND invite.user_id<>?
    AND (SELECT count(*) FROM profile_relationships x WHERE x.pass_id=pass.id AND x.ended_at IS NULL)=1
    AND NOT EXISTS(SELECT 1 FROM admission_units existing WHERE existing.pass_id=pass.id AND existing.scope_id=event.id)
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=pass.id AND transfer.state='pending')
    AND ${partyEligibilitySql('event', 'pass')}
    AND ${guard.sql} ORDER BY pass.id LIMIT 30`,
    [
      ...times(now).slice(0, -1),
      now,
      session.userId,
      now,
      tokenHash,
      session.userId,
      now,
      ...guard.params,
    ],
  );
}
