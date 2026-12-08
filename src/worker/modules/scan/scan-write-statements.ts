import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exists, type GrantCond, notExists } from '../../platform/authority-cond.ts';
import { gte, lte, ne, orNull, type WhereValue } from '../../platform/authority-expr.ts';
import type { EventRow } from '../events/repo.ts';
import type { AdmissionPlan } from './admission-types.ts';
import { RACE_GATE_WRITE, RACE_PRESENCE_WRITE } from './race-tags.ts';
import type { GateRule } from './repo-gates.ts';
import type { ScanGateSnapshot, ScanPresenceSnapshot } from './repo-scan-effect.ts';
import { wonGate } from './scan-write-grant.ts';

export interface Finalize {
  id: string;
  claimAt: number;
  outcome: 'ok' | 'heads_up' | 'refused';
  reason: string | null;
  /** Whether an override can lift this refusal; stored 0 when unset, never null for a refusal. */
  refusalOverridable?: boolean;
  passId: string | null;
  templateId: string | null;
  actionId: string | null;
  actionKind: string | null;
  passVersion: number | null;
  overrideOf: string | null;
  approvedBy: string | null;
  /** Approve as: the named approver (D29). */
  approvedFor?: string | null;
  /** The approved help request this scan spent. */
  helpRequestId?: string | null;
  direction?: 'in' | 'out';
  presenceScope?: string;
  eventId?: string;
  /** A value action's amount and the input's value before and after, JSON text. */
  value?: { amount: number | null; before: string; after: string };
  /** A tap-out of a voided, ended or suspended pass (OC4). */
  passState?: 'voided' | 'expired' | 'suspended';
  /** A tap-out at a tracked zone of an Access card: never a visit (`visit = 0`). */
  noVisit?: boolean;
  /** Why the stay this scan ended was not ended by a tap-out (SA §20.7). */
  outCause?: 'stay' | 'clear' | 'desk' | 'forced' | 'zone';
  /** An Access card's scan: the deciding zone, the plan then, and whether it started a visit (grants only). */
  access?: { zoneId: string | null; plan: string; visit: boolean | null };
}

/** Close this pending generation. Zero rows come back when the claim moved or another variant already closed it. */
export function finalizeScan(g: Grant, f: Finalize, when: GrantCond[] = []): GrantedStatement {
  return g.update('scans', {
    set: {
      state: 'done',
      outcome: f.outcome,
      reason: f.reason,
      ...(f.outcome === 'ok' ? {} : { refusal_overridable: f.refusalOverridable ? 1 : 0 }),
      pass_id: f.passId,
      template_id: f.templateId,
      action_id: f.actionId,
      action_kind: f.actionKind,
      pass_version: f.passVersion,
      override_of: f.overrideOf,
      approved_by: f.approvedBy,
      ...(f.approvedFor ? { approved_for: f.approvedFor } : {}),
      ...(f.helpRequestId ? { help_request_id: f.helpRequestId } : {}),
      direction: f.direction ?? null,
      presence_scope: f.presenceScope ?? null,
      ...(f.eventId ? { event_id: f.eventId } : {}),
      ...(f.outCause ? { out_cause: f.outCause } : {}),
      ...(f.noVisit ? { visit: 0 } : {}),
      ...(f.passState ? { pass_state: f.passState } : {}),
      ...(f.value
        ? { amount: f.value.amount, before_value: f.value.before, after_value: f.value.after }
        : {}),
      ...(f.access
        ? {
            zone_id: f.access.zoneId,
            access_plan: f.access.plan,
            ...(f.access.visit === null ? {} : { visit: f.access.visit ? 1 : 0 }),
          }
        : {}),
    },
    where: { id: f.id, state: 'pending', at: f.claimAt },
    when,
    returning: ['id'],
  });
}

/** The pre-signed ledger row, only if the scan closed with this outcome (and reason). */
export function ledgerEvent(
  g: Grant,
  row: EventRow,
  scanId: string,
  outcome: string,
  reason: string | null,
): GrantedStatement {
  return g.insertSelect(
    'pass_events',
    ['id', 'pass_id', 'kind', 'device', 'actor_type', 'actor_id', 'data', 'at'],
    [row.id, row.pass_id, row.kind, row.device, row.actor_type, row.actor_id, row.data, row.at],
    { when: [exists('scans', { id: scanId, state: 'done', outcome, reason })], returning: ['id'] },
  );
}

export interface GateWrite {
  passId: string;
  actionId: string;
  scope: string;
  templateId: string;
  kind: string;
  scanId: string;
  rule: GateRule;
  /** The clock the cooldown is judged at. */
  at: number;
  before: ScanGateSnapshot | null;
  after: ScanGateSnapshot;
  /** Take over an existing row even though none was seen: an `always` gate never blocks (value actions). */
  takeOver?: boolean;
}

/**
 * The admission read, repeated in the gate write: presence is still the row the plan saw, and a
 * single or daily pass has no entry since its limit. Another door, action or undo that admitted the
 * pass in between makes this scan lose the gate instead of admitting it twice.
 */
export function admissionConds(
  passId: string,
  plan: AdmissionPlan,
  presenceBefore: ScanPresenceSnapshot | null,
): GrantCond[] {
  const presence = { pass_id: passId, scope: plan.scope };
  const conds = [
    presenceBefore
      ? exists('scan_presence', { ...presence, last_scan_id: presenceBefore.lastScanId })
      : notExists('scan_presence', presence),
  ];
  if (plan.limited && plan.state.direction === 'in') {
    const since = plan.limitSince ?? 0;
    conds.push(
      notExists('scan_presence', { ...presence, last_entry_at: gte(since) }),
      notExists('scans', {
        pass_id: passId,
        ...(plan.event ? { event_id: plan.event.id } : {}),
        outcome: 'ok',
        action_kind: 'check_in',
        direction: orNull(ne('out')),
        undone_by: null,
        at: gte(since),
      }),
    );
  }
  return conds;
}

/** One heads-up is let through once: no other scan already overrode it. */
export const overrideOpen = (overrideOf: string): GrantCond =>
  notExists('scans', { override_of: overrideOf, outcome: 'ok' });

/** This scan wrote the presence row. */
export const holdsPresence = (passId: string, scope: string, scanId: string): GrantCond =>
  exists('scan_presence', { pass_id: passId, scope, last_scan_id: scanId });

/** Every condition holds. */
export const allOf = (conds: readonly GrantCond[]): GrantCond => ({
  render: (b, scope, t, row) => conds.map((c) => `(${c.render(b, scope, t, row)})`).join(' AND '),
});

/** First scan wins: insert, or take over the observed row when the rule lets this scan through. */
export function writeGate(g: Grant, w: GateWrite, when: GrantCond[]): GrantedStatement {
  const { after } = w;
  const columns = [
    'pass_id',
    'action_id',
    'scope',
    'template_id',
    'kind',
    'state',
    'count',
    'first_at',
    'last_at',
    'last_scan_id',
  ];
  const values = [
    w.passId,
    w.actionId,
    w.scope,
    w.templateId,
    w.kind,
    after.state,
    1,
    after.firstAt,
    after.lastAt,
    w.scanId,
  ];
  const base = { when, returning: ['last_scan_id'] };
  if (!w.before && !w.takeOver)
    return g.upsert('scan_gates', columns, values, {
      ...base,
      doNothing: true,
      tag: RACE_GATE_WRITE,
    });
  const rule: Record<string, WhereValue> =
    w.rule.rule === 'once'
      ? { state: 'undone' }
      : w.rule.rule === 'cooldown'
        ? { last_at: lte(w.at - w.rule.cooldownMs) }
        : {};
  return g.upsert('scan_gates', columns, values, {
    ...base,
    tag: RACE_GATE_WRITE,
    copy: { prev_state: 'state', prev_last_at: 'last_at', prev_scan_id: 'last_scan_id' },
    update: ['state', 'last_at', 'last_scan_id'],
    inc: ['count'],
    where: { ...rule, last_scan_id: ne(w.scanId) },
  });
}

/**
 * An admission record (not occupancy: Who's in never shows it): a non-re-entry event, scope `''` or a
 * day scope. It follows the gate, written only when this scan holds it. Places use the builder.
 */
export function writeAdmissionRecord(
  g: Grant,
  gate: { passId: string; actionId: string; scope: string },
  scanId: string,
  before: ScanPresenceSnapshot | null,
  after: ScanPresenceSnapshot,
): GrantedStatement {
  const columns = [
    'pass_id',
    'scope',
    'state',
    'tracking',
    'entered_at',
    'first_at',
    'last_entry_at',
    'last_scan_id',
  ];
  const values = [
    after.passId,
    after.scope,
    after.state,
    after.tracking,
    after.enteredAt,
    after.firstAt,
    after.lastEntryAt,
    scanId,
  ];
  const when = [wonGate(gate, scanId)];
  if (!before)
    return g.upsert('scan_presence', columns, values, {
      when,
      doNothing: true,
      tag: RACE_PRESENCE_WRITE,
    });
  return g.upsert('scan_presence', columns, values, {
    when,
    tag: RACE_PRESENCE_WRITE,
    copy: {
      prev_state: 'state',
      prev_tracking: 'tracking',
      prev_entered_at: 'entered_at',
      prev_first_at: 'first_at',
      prev_last_entry_at: 'last_entry_at',
      prev_scan_id: 'last_scan_id',
    },
    update: [
      'state',
      'tracking',
      'entered_at',
      'last_scan_id',
      ...(after.state === 'in' ? ['last_entry_at'] : []),
    ],
    where: { last_scan_id: before.lastScanId },
  });
}
