import type { AssuranceLevel, BadgeFactor } from '../../../shared/contracts/assurance.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { writePart } from '../../platform/authority-include.ts';
import type { Binds } from '../../platform/authority-principal.ts';
import { staffUsableSql } from './staff-usable.ts';

/** The tables an override grant writes: its own row, and a Secure read's counter. */
export const OVERRIDE_TABLES = ['scan_overrides', 'nfc_tag_sun'] as const;

/** The override row is in the state the step expects, in this org, mode and device, and not expired. */
export const confirmCheck = (o: {
  id: string;
  orgId: string;
  mode: string;
  scannerId: string;
  expect: 'open' | 'pin';
  now: number;
}): Check => ({
  reason: 'lineage',
  ok: (b) => `EXISTS (SELECT 1 FROM scan_overrides o
    WHERE o.id = ${b.bind(o.id)} AND o.org_id = ${b.bind(o.orgId)} AND o.mode = ${b.bind(o.mode)}
      AND o.scanner_id = ${b.bind(o.scannerId)} AND o.state = ${b.bind(o.expect)}
      AND o.expires_at > ${b.bind(o.now)}
      AND (o.state <> 'pin' OR o.pin_expires_at > ${b.bind(o.now)})
      AND EXISTS (SELECT 1 FROM scan_staff r WHERE r.id = o.requester_staff_id AND r.org_id = o.org_id
        AND ${staffUsableSql(o.mode, 'r')}
        AND r.disabled_at IS NULL AND r.auth_epoch = o.requester_auth_epoch))`,
});

export interface OverrideAdvance {
  id: string;
  from: 'open' | 'pin';
  to: 'pin' | 'granted';
  approverStaffId: string;
  approverBadgeId: string;
  approverAuthEpoch: number;
  approverPassId: string;
  approverCredentialGen: number;
  approverLifecycleGen: number;
  factor: BadgeFactor;
  pinExpiresAt: number | null;
  pinKind: 'none' | 'personal' | null;
  decidedLevel: AssuranceLevel | null;
  configRevision: number | null;
  now: number;
  grantMs: number;
}

/** Moves the override one step in the confirm batch; it matches no row unless it is still in `from`. */
export function advanceOverride(g: Grant, a: OverrideAdvance): GrantedStatement[] {
  const granted = a.to === 'granted';
  return g.include(
    writePart(
      `UPDATE scan_overrides SET state = ?, approver_staff_id = ?, approver_badge_id = ?,
         approver_auth_epoch = ?, approver_pass_id = ?, approver_credential_gen = ?,
         approver_lifecycle_gen = ?, factor = ?, pin_expires_at = ?, pin_kind = ?, decided_level = ?,
         config_revision = ?, granted_at = ?, grant_expires_at = ?
       WHERE id = ? AND org_id = {org} AND mode = {mode} AND state = ? AND {grant}
       RETURNING id`,
      [
        a.to,
        a.approverStaffId,
        a.approverBadgeId,
        a.approverAuthEpoch,
        a.approverPassId,
        a.approverCredentialGen,
        a.approverLifecycleGen,
        a.factor,
        a.pinExpiresAt,
        a.pinKind,
        a.decidedLevel,
        a.configRevision,
        granted ? a.now : null,
        granted ? a.now + a.grantMs : null,
        a.id,
        a.from,
      ],
    ),
  );
}

/** What the action's batch binds the grant to: the override, the device, the action and its summary. */
export interface OverrideSpend {
  overrideId: string;
  scannerId: string;
  requestHash: string;
  /** Derived from the action being committed, not read from the row. */
  bindingHash: string;
  requesterStaffId: string;
  needs: 'manager' | 'desk';
  /** The scan that spends it. */
  scanId: string;
}

/**
 * The grant is whole at spend: granted, in time, for this device, this action and this summary, its
 * approver still the person and role that decided (an `auth_epoch` bump voids it), the policy revision
 * unchanged, and the requester's device still paired. Reason `staff`: the action's batch maps it to
 * `APPROVAL_GRANT_INVALID`.
 */
export const overrideCheck = (
  orgId: string,
  mode: string,
  s: OverrideSpend,
  now: number,
): Check => ({
  reason: 'staff',
  ok: (b) => `EXISTS (SELECT 1 FROM scan_overrides o
    JOIN scanners d ON d.id = o.scanner_id AND d.org_id = o.org_id
    JOIN scan_staff a ON a.id = o.approver_staff_id AND a.org_id = o.org_id
    JOIN orgs g ON g.id = o.org_id
    WHERE o.id = ${b.bind(s.overrideId)} AND o.org_id = ${b.bind(orgId)} AND o.mode = ${b.bind(mode)}
      AND o.state = 'granted' AND o.grant_expires_at > ${b.bind(now)}
      AND o.scanner_id = ${b.bind(s.scannerId)} AND o.request_hash = ${b.bind(s.requestHash)}
      AND o.binding_hash = ${b.bind(s.bindingHash)} AND o.needs = ${b.bind(s.needs)}
      AND o.requester_staff_id = ${b.bind(s.requesterStaffId)}
      AND EXISTS (SELECT 1 FROM scan_staff r WHERE r.id = o.requester_staff_id AND r.org_id = o.org_id
        AND ${staffUsableSql(mode, 'r')}
        AND r.disabled_at IS NULL AND r.auth_epoch = o.requester_auth_epoch)
      AND ${staffUsableSql(mode, 'a')}
      AND a.disabled_at IS NULL AND a.auth_epoch = o.approver_auth_epoch
      AND (a.role = 'manager' OR (o.needs = 'desk' AND a.role = 'desk'))
      AND g.config_revision = o.config_revision
      AND d.revoked_at IS NULL AND d.token_hash IS NOT NULL)`,
});

/** Spends the override in the action's batch; a second spend finds it `used` and `overrideCheck` refuses the batch. */
export const spendOverride = (g: Grant, s: OverrideSpend, now: number): GrantedStatement[] =>
  g.include(
    writePart(
      `UPDATE scan_overrides SET state = 'used', used_at = ?, used_scan_id = ?
       WHERE id = ? AND org_id = {org} AND mode = {mode} AND state = 'granted' AND {grant}
       RETURNING id`,
      [now, s.scanId, s.overrideId],
    ),
  );

/** Static-factor overrides one Manager may approve on one device an hour (the design names no number). */
export const STATIC_PER_DEVICE_PER_HOUR = 3;
const STATIC_FACTORS: readonly BadgeFactor[] = ['static', 'printed', 'basic-nfc'];

/**
 * The hourly budget and, for a static factor, the per-device cap, counted in the grant batch so parallel
 * confirms cannot pass them together. Budget refusals read `config` (OVERRIDE_LIMIT); the static cap reads `limit`
 * (OVERRIDE_FACTOR: use a rolling code or a secure tag).
 */
export const capChecks = (o: {
  orgId: string;
  approverId: string;
  scannerId: string;
  factor: BadgeFactor;
  budget: number;
  since: number;
}): Check[] => [
  {
    reason: 'config',
    ok: (b) => `(SELECT COUNT(*) FROM scan_overrides c WHERE c.org_id = ${b.bind(o.orgId)}
      AND c.approver_staff_id = ${b.bind(o.approverId)} AND c.granted_at >= ${b.bind(o.since)}) < ${b.bind(o.budget)}`,
  },
  ...(STATIC_FACTORS.includes(o.factor)
    ? [
        {
          reason: 'limit' as const,
          ok: (
            b: Binds,
          ) => `(SELECT COUNT(*) FROM scan_overrides c WHERE c.org_id = ${b.bind(o.orgId)}
      AND c.approver_staff_id = ${b.bind(o.approverId)} AND c.scanner_id = ${b.bind(o.scannerId)}
      AND c.granted_at >= ${b.bind(o.since)} AND c.factor IN ('static', 'printed', 'basic-nfc'))
      < ${b.bind(STATIC_PER_DEVICE_PER_HOUR)}`,
        },
      ]
    : []),
];
