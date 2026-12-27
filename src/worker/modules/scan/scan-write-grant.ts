import { type Grant, grant } from '../../platform/authority.ts';
import { type Check, exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import { exists, type GrantCond, not, tenantCheck } from '../../platform/authority-cond.ts';
import type { DenialOptions } from '../../platform/errors.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { scanActorChecks, scanCapabilityChecks, scanPrincipal } from './authority-checks.ts';
import type { ScanActor } from './guard.ts';
import { approveAsFences } from './repo-approve-as-fence.ts';
import { type OverrideSpend, overrideCheck, spendOverride } from './repo-override-grant.ts';
import { redeemCheck, type ScanRedeem, spendRedeem } from './repo-redeem-grant.ts';
import { credentialRefChecks } from './repo-scan-checks.ts';
import type { ScanEventRow } from './repo-scope.ts';
import { onlyApproverCheck } from './repo-staff.ts';
import { tagBindingCheck } from './repo-tags-resolve.ts';
import { type ScanPassFacts, scanPassChecks } from './scan-pass-checks.ts';

/** Who an audit row names: the scanner, or the signed-in admin. A key acting as the till is named by `detail.viaKeyId`, as `mark-out.ts` does. */
export const scanAuditActor = (actor: ScanActor) =>
  ({
    actorType: actor.actor.type === 'scanner' ? 'scanner' : 'user',
    actorId: actor.actor.id,
  }) as const;

/** A manager whose PIN was verified. `sole`: they approved their own request as the only approver (re-counted at commit). */
export interface ScanApprover {
  id: string;
  authEpoch: number;
  deskOk?: boolean;
  sole?: { scanId: string };
  /** The approval is a remote one: the approved help request this scan spends. */
  redeem?: ScanRedeem;
  /** An in-person override (BL6): the granted override this scan spends. */
  override?: OverrideSpend;
  /** An Approve as (D29): the scan row also records this named person (`approved_for`). */
  approvedFor?: string;
  /** What `scan.approval.decided` records for this decision; ids only. */
  decided?: { scanId: string; detail: ApprovalDecision };
}

/** The `scan.approval.decided` detail: the mode, how it was decided and who was involved. */
export interface ApprovalDecision {
  pinMode: 'always' | 'shared' | 'never';
  pinEntered: boolean;
  via: 'pin' | 'approve_as' | 'badge';
  requesterScannerId: string | null;
  approverScannerId: string | null;
  tappedByStaffId: string | null;
  /** The person whose PIN approved, when it is not the one signed in. */
  approverStaffId?: string;
  approveAsStaffId: string | null;
  /** An in-person override (BL6): the grant this decision spent. */
  overrideId?: string;
}

export interface ScanWriteInput {
  purpose: `org_mode.scan.${'shared_presentation' | 'presentation' | 'presentation_cancel' | 'profile_check' | 'profile_desk_challenge' | 'profile_desk_open' | 'profile_desk_cancel' | 'profile_view' | 'profile_outcome' | 'claim' | 'check_in' | 'value' | 'held' | 'stop' | 'undo' | 'tag.bind' | 'tag.unbind' | 'tag.enroll' | 'tag.sun_burn' | 'hold' | 'roll_call' | 'note' | 'rolling_mark' | 'rolling_quad_mark' | 'identify' | 'profile_desk_reset' | 'profile_desk_skip' | 'profile_reset_view' | 'profile_reset_outcome' | 'profile_customer' | 'unit_reserve' | 'unit_close' | 'passage_register' | 'passage_deliver' | 'passage_finish'}`;
  now: number;
  /** The operation's event when it is not the actor's. */
  event?: ScanEventRow | null;
  /** Only this template's membership is checked. */
  templateId?: string;
  pass?: { id: string; facts: ScanPassFacts };
  /** A manager whose PIN was verified for this action. */
  approver?: ScanApprover | null;
  /** Held: the answer shown names this gate holder and must still be true. */
  holder?: { passId: string; actionId: string; scope: string; lastScanId: string } | null;
  /** None of the presented credential's references may be retired by a transfer in this mode. */
  credentialRefs?: readonly string[];
  /** A current, viewer-confirmed preflight. Its exact checks are included at admission. */
  profileAdmission?: import('./profile-admission.ts').ProfileAdmission | undefined;
  /** Further checks of the operation itself (a value action's pass write adds its row version). */
  checks?: readonly Check[];
  target?: string;
  codes?: DenialOptions['codes'];
  /** Mark as out only (C16): a paused session still lets the desk clear who is inside (a sign-out refuses it); its config epoch is still compared. */
  pausedSession?: boolean;
  /** A desk may close an existing visit even after consent is withdrawn. */
  safetyExit?: boolean;
  /** Unguarded tables the grant's parts write. */
  tables?: string[];
}

/**
 * The one grant every scan write goes through: the actor's epochs, the pass's lineage, the tag and
 * binding a tag read chose it by and, when present, the approving manager. Refusals keep the device paired except `actor` (a re-pair).
 */
export function scanWriteGrant(ctx: ServiceContext, actor: ScanActor, i: ScanWriteInput): Grant {
  if (i.profileAdmission && i.profileAdmission.passId !== i.pass?.id)
    throw new ConflictError('This presentation requires a fresh check.', 'PROFILE_REVIEW_REQUIRED');
  const templateId = i.templateId ?? i.pass?.facts.pass.templateId;
  const g = grant(ctx, {
    purpose: i.purpose,
    principal: scanPrincipal(actor),
    ...(i.target ? { target: i.target } : {}),
    checks: [
      ...scanCapabilityChecks(actor),
      ...scanActorChecks(actor, {
        now: i.now,
        ...(i.pausedSession ? { read: { pausedSession: true } } : {}),
        ...(i.event === undefined ? {} : { event: i.event }),
        ...(templateId ? { templateId } : {}),
      }),
      ...(i.pass ? scanPassChecks(i.pass.id, i.pass.facts) : []),
      ...(i.pass &&
      !i.safetyExit &&
      actor.mode === 'test' &&
      (i.purpose === 'org_mode.scan.check_in' || i.purpose === 'org_mode.scan.value')
        ? i.profileAdmission?.passId === i.pass.id
          ? i.profileAdmission.checks
          : [rowIs('passes', i.pass.id, { profile_required: 0 })]
        : []),
      ...(i.pass &&
      actor.mode === 'test' &&
      ['org_mode.scan.check_in', 'org_mode.scan.value'].includes(i.purpose)
        ? [
            tenantCheck(
              'lineage',
              `NOT EXISTS (SELECT 1 FROM admission_allocations unit
          WHERE unit.org_id={org} AND unit.mode={mode} AND unit.pass_id=?
            AND (unit.state='active' OR (unit.spent=1 AND EXISTS(
              SELECT 1 FROM admission_visits visit JOIN admission_units used ON used.id=visit.unit_id
              WHERE used.scope_id=unit.scope_id AND used.pass_id=unit.pass_id AND visit.exit_id IS NULL
                AND unit.scope_id=? AND ?=1))))`,
              [
                i.pass.id,
                (i.event ?? actor.event)?.id ?? '',
                i.purpose === 'org_mode.scan.check_in' &&
                !i.safetyExit &&
                actor.settings.direction !== 'out'
                  ? 1
                  : 0,
              ],
            ),
          ]
        : []),
      ...credentialRefChecks(i.credentialRefs),
      ...(actor.tag ? [tagBindingCheck(actor.tag, i.now)] : []),
      ...(i.checks ?? []),
      ...(i.approver?.approvedFor ? approveAsFences(actor, i.approver.approvedFor, i.now) : []),
      ...(i.approver?.override
        ? [overrideCheck(actor.orgId, actor.mode, i.approver.override, i.now)]
        : []),
      ...(i.approver?.redeem
        ? [redeemCheck(actor.orgId, actor.mode, i.approver, i.approver.redeem, i.now)]
        : i.approver
          ? [
              rowIs(
                'scan_staff',
                i.approver.id,
                {
                  // A Desk approver is pinned as Desk: the session allowed it, and a role change bumps `auth_epoch`.
                  role: i.approver.deskOk ? 'desk' : 'manager',
                  disabled_at: null,
                  auth_epoch: i.approver.authEpoch,
                },
                'staff',
              ),
            ]
          : []),
      ...(i.approver?.sole
        ? [onlyApproverCheck(actor.orgId, i.approver.id, actor.settings.approvals === 'desk')]
        : []),
      ...(i.holder
        ? [
            exactlyOne(
              'scan_gates',
              {
                pass_id: i.holder.passId,
                action_id: i.holder.actionId,
                scope: i.holder.scope,
                last_scan_id: i.holder.lastScanId,
              },
              undefined,
              'stale',
            ),
          ]
        : []),
    ],
    ...(i.tables
      ? {
          tables: [
            ...i.tables,
            ...(i.approver?.redeem ? ['scan_help_requests'] : []),
            ...(i.approver?.override ? ['scan_overrides'] : []),
          ],
        }
      : {}),
    codes: {
      lineage: 'SCAN_PASS_CHANGED',
      config: 'SCAN_CONFIG_CHANGED',
      staff:
        i.approver?.redeem || i.approver?.override
          ? 'APPROVAL_GRANT_INVALID'
          : 'SCAN_STAFF_CHANGED',
      stale: 'SCAN_IN_PROGRESS',
      ...i.codes,
    },
  });
  if (i.approver?.redeem) spendRedeem(g, i.approver.redeem, i.now);
  if (i.approver?.override) spendOverride(g, i.approver.override, i.now);
  // The audit row commits with the scan: nothing records the approval without the grant holding.
  if (i.approver?.sole)
    g.add(
      grantedAudit(g, ctx, {
        orgId: actor.orgId,
        ...scanAuditActor(actor),
        action: 'scan.approved_alone',
        targetType: 'scan',
        targetId: i.approver.sole.scanId,
        detail: {
          kind: 'sole',
          staffId: i.approver.id,
          role: i.approver.deskOk ? 'desk' : 'manager',
        },
      }),
    );
  if (i.approver?.decided)
    g.add(
      grantedAudit(g, ctx, {
        orgId: actor.orgId,
        ...scanAuditActor(actor),
        action: 'scan.approval.decided',
        targetType: 'scan',
        targetId: i.approver.decided.scanId,
        detail: { ...i.approver.decided.detail },
      }),
    );
  return g;
}

/** Every table a scan write grant may name; each purpose lists what it writes. */
export const SCAN_STOP_TABLES = [
  'scans',
  'pass_events',
  'scan_retention_proofs',
  'scan_retention_seals',
];
/** A held or committed scan also returns its verified PIN's attempt (`counters`). */
export const SCAN_HELD_TABLES = [...SCAN_STOP_TABLES, 'counters'];
export const SCAN_COMMIT_TABLES = [
  ...SCAN_HELD_TABLES,
  'scan_gates',
  'scan_presence',
  'scan_place_revs',
];

/** "This scan took the gate." */
export const wonGate = (
  gate: { passId: string; actionId: string; scope: string },
  scanId: string,
) =>
  exists('scan_gates', {
    pass_id: gate.passId,
    action_id: gate.actionId,
    scope: gate.scope,
    last_scan_id: scanId,
  });

export const scanIs = (scanId: string, where: Record<string, string | number | null> = {}) =>
  exists('scans', { id: scanId, ...where });

/** A capacity-bounded event still has room. The predicate is the one the preflight read, run in the statement. */
export function capacityOpen(full: {
  sql: string;
  params: readonly (string | number)[];
}): GrantCond {
  return {
    render: (b) => {
      let at = 0;
      const sql = full.sql.replace(/\?/g, () => b.bind(full.params[at++]));
      return `NOT COALESCE((${sql}), 0)`;
    },
  };
}

export { not };

/**
 * Side statements were written for the old fences: they read the tenant from their JSON. In a grant the tenant is the grant's: `{org}` and `{mode}` replace those reads,
 * so a part can never name another tenant.
 */
export function partSql(sql: string): string {
  return sql
    .replace(/\/\*.*?\*\//gs, '')
    .replace(/json_extract\(input\.j,'\$\.(?:proof\.|scan\.|event\.)?(?:orgId|org_id)'\)/g, '{org}')
    .replace(/json_extract\(input\.j,'\$\.(?:proof\.|scan\.|event\.)?mode'\)/g, '{mode}')
    .replace(/(\w+)\.org_id\s*=\s*\w+\.org_id/g, '$1.org_id={org}')
    .replace(/(\w+)\.mode\s*=\s*\w+\.mode/g, '$1.mode={mode}');
}
