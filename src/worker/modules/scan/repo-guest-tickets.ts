import type { GuestTicketRequest } from '../../../shared/contracts/scan-guest-tickets.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { EVENT_CODES } from './events-statements.ts';
import { adminActorOf, adminGrant, audited, eventEpoch } from './repo-admin-grant.ts';
import { eventMatchSql } from './repo-event-match.ts';
import type { ConsoleEventRow } from './repo-events.ts';
import { type GuestManager, guestPermissions } from './repo-guest-allowances.ts';
import { scanRead, scanReadAuthority } from './repo-read-authority.ts';

const eligible = `scope.opens_at=e.opens_at AND scope.closes_at=e.closes_at AND scope.closes_at>?
  AND e.archived_at IS NULL AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
  AND p.profile_required=0 AND p.test_data_quarantined=0 AND ${eventMatchSql('e', 'p')}
  AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
  AND NOT EXISTS(SELECT 1 FROM admission_units x WHERE x.scope_id=e.id AND x.pass_id=p.id)
  AND NOT EXISTS(SELECT 1 FROM admission_allocations x WHERE x.scope_id=e.id AND x.pass_id=p.id AND x.state='active')`;

export async function ticketRows(
  ctx: ServiceContext,
  authority: GuestManager,
  event: ConsoleEventRow,
  filter: { cursor?: string | undefined; passId?: string },
) {
  const now = ctx.clock.now();
  const auth = scanReadAuthority(authority.actor, {
    now,
    extraChecks: guestPermissions(authority),
  });
  const result = await scanRead(
    ctx.env.DB,
    auth,
    `SELECT p.id AS passId,p.owner_generation AS ownerGeneration,ticket.id AS ticketId
    FROM ${auth.rows} admission_scopes scope
    JOIN scan_events e ON e.id=scope.id AND e.org_id=scope.org_id AND e.mode=scope.mode
    JOIN scan_event_templates et ON et.event_id=e.id
    JOIN passes p ON p.template_id=et.template_id AND p.org_id=e.org_id AND p.mode=e.mode
    LEFT JOIN ticket_reservations ticket ON ticket.scope_id=scope.id AND ticket.pass_id=p.id
      AND ticket.org_id=scope.org_id AND ticket.mode=scope.mode AND ticket.state<>'released'
    WHERE ${auth.present} AND ${auth.tenantOnce('scope', 'admission_scopes')}
      AND scope.id=? AND e.config_epoch=? AND ${eligible}
      AND (ticket.id IS NULL OR (ticket.state='held' AND (ticket.expires_at IS NULL OR ticket.expires_at>?)))
      ${filter.cursor ? 'AND p.id>?' : ''} ${filter.passId ? 'AND p.id=?' : ''}
    ORDER BY p.id LIMIT 31`,
    [
      event.id,
      event.configEpoch,
      now,
      now,
      ...(filter.cursor ? [filter.cursor] : []),
      ...(filter.passId ? [filter.passId] : []),
    ],
  ).all<{ passId: string; ownerGeneration: number; ticketId: string | null }>();
  return result.results;
}

export async function reserveGuestTicket(
  ctx: ServiceContext,
  authority: GuestManager,
  event: ConsoleEventRow,
  input: GuestTicketRequest,
) {
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const g = adminGrant(
    ctx,
    'org_mode.scan.event.guest_ticket',
    authority.userId,
    authority,
    event.orgId,
    [
      eventEpoch(event.id, input.eventRevision),
      ...guestPermissions(authority),
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM admission_scopes scope
       JOIN scan_events e ON e.id=scope.id AND e.org_id={org} AND e.mode={mode}
       JOIN scan_event_templates et ON et.event_id=e.id
       JOIN passes p ON p.template_id=et.template_id AND p.org_id={org} AND p.mode={mode}
       WHERE scope.org_id={org} AND scope.mode={mode} AND scope.id=? AND p.id=? AND p.owner_generation=?
         AND ${eligible}
         AND NOT EXISTS(SELECT 1 FROM ticket_reservations ticket WHERE ticket.org_id={org} AND ticket.mode={mode}
           AND ticket.scope_id=scope.id AND ticket.pass_id=p.id AND ticket.state<>'released'))`,
        [event.id, input.passId, input.ownerGeneration, now],
      ),
    ],
    EVENT_CODES,
    event.id,
    ['ticket_reservations'],
  );
  g.insertSelect(
    'ticket_reservations',
    ['id', 'scope_id', 'pass_id', 'order_ref', 'unit_no', 'state'],
    [id, event.id, input.passId, id, 1, 'held'],
  );
  g.assert('lineage', [
    exists('ticket_reservations', { id, scope_id: event.id, pass_id: input.passId, state: 'held' }),
  ]);
  g.add(
    audited(g, ctx, {
      orgId: event.orgId,
      ...adminActorOf(authority, authority.userId),
      action: 'scan_event.update',
      targetType: 'scan_event',
      targetId: event.id,
      detail: { fields: ['guestTicket'], passId: input.passId },
    }),
  );
  await g.commit();
}
