import type { GuestAllowanceRequest } from '../../../shared/contracts/scan-guest-allowances.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { capabilityChecks } from '../passes/repo-authority.ts';
import { EVENT_CODES } from './events-statements.ts';
import { adminActorOf, adminGrant, audited, eventEpoch } from './repo-admin-grant.ts';
import type { EventAuthority } from './repo-event-keyset.ts';
import type { ConsoleEventRow } from './repo-events.ts';
import { scanRead, scanReadAuthority } from './repo-read-authority.ts';

export type GuestManager = Extract<EventAuthority, { kind: 'session' }>;

export const guestPermissions = (authority: GuestManager) => [
  ...capabilityChecks({ ...authority, capability: 'passes:read' }),
  ...capabilityChecks({ ...authority, capability: 'passes:operate' }),
];

export async function allowanceRows(
  ctx: ServiceContext,
  authority: GuestManager,
  event: ConsoleEventRow,
  filter: { after?: string | undefined; passId?: string },
) {
  const now = ctx.clock.now();
  const auth = scanReadAuthority(authority.actor, {
    now,
    extraChecks: guestPermissions(authority),
  });
  const scope = await scanRead(
    ctx.env.DB,
    auth,
    `SELECT scope.arrivals FROM ${auth.rows} admission_scopes scope
    JOIN scan_events e ON e.org_id=scope.org_id AND e.mode=scope.mode AND e.id=scope.id
    WHERE ${auth.present} AND ${auth.tenantOnce('scope', 'admission_scopes')}
      AND scope.id=? AND e.config_epoch=? AND scope.closes_at>? AND e.archived_at IS NULL`,
    [event.id, event.configEpoch, now],
  ).first<{ arrivals: number }>();
  if (!scope) return null;
  const result = await scanRead(
    ctx.env.DB,
    auth,
    `SELECT p.id AS passId,COALESCE(p.display_title,t.name) AS title,p.owner_generation AS ownerGeneration,
      l.id AS allowanceId,l.issued AS included,(l.issued-l.used-l.delegated) AS remaining
    FROM ${auth.rows} passes p
    JOIN templates t ON t.id=p.template_id
    JOIN scan_event_templates et ON et.template_id=t.id AND et.event_id=?
    JOIN scan_events e ON e.id=et.event_id AND e.org_id=p.org_id AND e.mode=p.mode
    LEFT JOIN membership_admission_rules r ON r.scope_id=e.id AND r.sponsor_pass_id=p.id
    LEFT JOIN membership_allowances l ON l.rule_id=r.id AND l.scope_id=e.id
    WHERE ${auth.present} AND ${auth.tenantOnce('p', 'passes')} AND e.config_epoch=?
      AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
      AND p.test_data_quarantined=0
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
      AND (r.id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM admission_units u WHERE u.scope_id=e.id AND u.pass_id=p.id))
      ${filter.after ? 'AND p.id>?' : ''} ${filter.passId ? 'AND p.id=?' : ''}
    ORDER BY p.id LIMIT 31`,
    [
      event.id,
      event.configEpoch,
      ...(filter.after ? [filter.after] : []),
      ...(filter.passId ? [filter.passId] : []),
    ],
  ).all<{
    passId: string;
    title: string;
    ownerGeneration: number;
    allowanceId: string | null;
    included: number | null;
    remaining: number | null;
  }>();
  return { arrivals: scope.arrivals, rows: result.results };
}

export function createAllowance(
  ctx: ServiceContext,
  authority: GuestManager,
  event: ConsoleEventRow,
  input: GuestAllowanceRequest,
) {
  const now = ctx.clock.now();
  const ruleId = ctx.ids.id();
  const allowanceId = ctx.ids.id();
  const g = adminGrant(
    ctx,
    'org_mode.scan.event.guests',
    authority.userId,
    authority,
    event.orgId,
    [
      eventEpoch(event.id, event.configEpoch),
      ...guestPermissions(authority),
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM admission_scopes scope
      JOIN scan_events e ON e.org_id={org} AND e.mode={mode} AND e.id=scope.id AND e.archived_at IS NULL
      JOIN scan_event_templates et ON et.event_id=e.id
      JOIN passes p ON p.org_id={org} AND p.mode={mode} AND p.template_id=et.template_id
      WHERE scope.org_id={org} AND scope.mode={mode} AND scope.id=? AND scope.closes_at>?
        AND scope.opens_at=e.opens_at AND scope.closes_at=e.closes_at
        AND p.id=? AND p.owner_generation=? AND p.status='active'
        AND p.test_data_quarantined=0 AND p.deleted_at IS NULL AND p.removed_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
        AND NOT EXISTS(SELECT 1 FROM admission_units u WHERE u.org_id={org} AND u.mode={mode} AND u.scope_id=scope.id AND u.pass_id=p.id)
        AND NOT EXISTS(SELECT 1 FROM membership_admission_rules r WHERE r.org_id={org} AND r.mode={mode} AND r.scope_id=scope.id AND r.sponsor_pass_id=p.id))`,
        [event.id, now, input.passId, input.ownerGeneration],
      ),
    ],
    EVENT_CODES,
    event.id,
    ['membership_admission_rules', 'membership_allowances'],
  );
  // The visit limit counts ticketed guests too. Only included guests spend the allowance.
  g.insertSelect(
    'membership_admission_rules',
    ['id', 'scope_id', 'sponsor_pass_id', 'visit_guest_max', 'period_guest_max'],
    [ruleId, event.id, input.passId, 2, input.included],
  );
  g.insertSelect(
    'membership_allowances',
    ['id', 'scope_id', 'rule_id', 'period_ref', 'from_ms', 'until_ms', 'issued'],
    [allowanceId, event.id, ruleId, event.id, event.opensAt, event.closesAt, input.included],
  );
  g.assert('lineage', [
    exists('membership_allowances', { id: allowanceId, rule_id: ruleId, issued: input.included }),
  ]);
  g.add(
    audited(g, ctx, {
      orgId: event.orgId,
      ...adminActorOf(authority, authority.userId),
      action: 'scan_event.update',
      targetType: 'scan_event',
      targetId: event.id,
      detail: { fields: ['guestAllowance'], passId: input.passId, included: input.included },
    }),
  );
  return { commit: () => g.commit(), id: allowanceId };
}
