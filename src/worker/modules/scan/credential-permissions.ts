import { type CheckInPolicy, CheckInPolicySchema } from '../../../shared/contracts/check-in.ts';
import { scanOf } from '../../../shared/scan-defaults.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  POLICY_LIMIT,
  type RecordRules,
  recordRules,
} from '../credential-offline/repo-record-rules.ts';
import { doorConfirm, sessionTakesType, tagsEnabled } from '../nfc/policy.ts';
import { plainRecordScan } from '../nfc/record-template.ts';
import { isNotFound, resolveTemplate } from '../passes/builder.ts';
import { doorCodesOf, mergeAcceptedLayers, orgCodesOf } from './accepted.ts';
import type { ScanActor } from './actor.ts';
import { dayLimitEnd } from './admission.ts';
import { admittingEntry, matchesEvent } from './admits.ts';
import { sessionAcceptsAt } from './batch-session-window.ts';
import { localDay } from './counts.ts';
import { sessionChanges } from './repo-roster.ts';
import { captureTemplateStamps } from './repo-scope-releases.ts';
import { captureObservedScanningSession } from './scanning-workspace-observation.ts';
import { nextEdgeAt, openAt } from './session-hours.ts';

// Compact v1 cannot prove an attended confirmation or apply first-use, time or event overrides.
function daily(rules: CheckInPolicy | undefined) {
  return Object.entries(rules ?? {}).every(
    ([key, value]) =>
      value == null || key === 'acceptedCodes' || (key === 'mode' && value === 'daily'),
  );
}

export function permitsBasicRecord(actor: ScanActor, standalone: boolean) {
  const { settings } = actor;
  return (
    (!standalone || !(actor.event || actor.events?.length || actor.admittedFrom)) &&
    daily(settings.checkIn) &&
    sessionTakesType(settings.tags?.types, null) &&
    doorConfirm(
      null,
      'uid',
      settings.tags?.confirmBasic,
      actor.role === 'door' || settings.roleWithoutSignIn === 'door',
    ) === 'none' &&
    doorCodesOf(actor).kinds.includes('basic-nfc')
  );
}

/** The same admitting event must allow the record at download and at capture. */
export function recordAdmission(actor: ScanActor, at: number) {
  const days = new Map<string, string>();
  return (row: { template_id: string; personalization: string; gate_scopes: string }) => {
    const pass = { templateId: row.template_id, personalization: JSON.parse(row.personalization) };
    let event = actor.event;
    if (actor.events) {
      const entry = admittingEntry(actor, pass, at);
      if (!entry) return null;
      event = entry === 'templates' ? null : entry.event;
    } else if (!matchesEvent(actor, pass)) return null;
    // Occupancy, units and shared capacity need coordinated writes.
    if (
      event &&
      (event.reentry ||
        event.unitAdmission ||
        event.capacity !== null ||
        event.opensAt > at ||
        at >= event.closesAt)
    )
      return null;
    const zone = event?.timeZone ?? actor.timeZone;
    const day = days.get(zone) ?? localDay(at, zone);
    days.set(zone, day);
    const taken: string[] = JSON.parse(row.gate_scopes);
    if (taken.includes(`day:${day}`) || (event && taken.includes(`event:${event.id}`))) return null;
    return { event, day };
  };
}

/** A session or event boundary can change which entry wins, even for an unchanged template. */
export function recordScopeUntil(actor: ScanActor, now: number) {
  const scopes = actor.events ?? (actor.event ? [{ event: actor.event }] : []);
  const zones = new Set([actor.timeZone]);
  let until = Number.MAX_SAFE_INTEGER;
  if (actor.scanningSession) {
    const parent = captureObservedScanningSession(actor)?.parent;
    if (
      parent?.status !== 'active' ||
      parent.archived_at !== null ||
      parent.deleted_at !== null ||
      !openAt(parent, now)
    )
      return now;
    until = nextEdgeAt(parent, now) ?? until;
  }
  for (const { event } of scopes) {
    if (event.opensAt <= now && now < event.closesAt) zones.add(event.timeZone);
    if (event.opensAt > now) until = Math.min(until, event.opensAt);
    if (event.closesAt > now) until = Math.min(until, event.closesAt);
  }
  // The list excludes passes already used on each local day. Recompute it when any day ends.
  for (const zone of zones) until = Math.min(until, dayLimitEnd(now, 1, zone));
  return until;
}

/** A queued tap belongs to the session window at capture, even if the door has since closed. */
export async function recordSessionAcceptsAt(
  ctx: ServiceContext,
  actor: ScanActor,
  clientTs: number,
) {
  if (!actor.scanningSession) return true;
  const parent = captureObservedScanningSession(actor)?.parent;
  if (!parent || parent.archived_at !== null || parent.deleted_at !== null) return false;
  const changes = await sessionChanges(ctx.env.DB, actor.scanningSession.id);
  return sessionAcceptsAt(actor, clientTs, changes);
}

/** A current release can withdraw a pinned action or raise its minimum role. */
export async function recordRuleCheck(ctx: ServiceContext, actor: ScanActor) {
  const [org, stamps] = await Promise.all([
    orgCodesOf(ctx, actor.orgId),
    captureTemplateStamps(ctx.env.DB, actor.orgId, actor.mode, actor.templateIds),
  ]);
  const active = new Map(stamps?.releases.map((r) => [r.templateId, r.version] as const));
  for (const legacy of stamps?.legacy ?? []) {
    if (legacy.versions.length === 1 && legacy.versions[0])
      active.set(legacy.templateId, legacy.versions[0]);
  }
  const cache = new Map<string, ReturnType<typeof scanOf>>();
  async function plain(templateId: string, version: string) {
    const key = JSON.stringify([templateId, version]);
    let scan = cache.get(key);
    if (!scan) {
      if (cache.size >= POLICY_LIMIT) return null;
      try {
        scan = scanOf((await resolveTemplate(ctx, actor.orgId, templateId, version)).manifest);
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
      cache.set(key, scan);
    }
    return plainRecordScan(scan) ? scan : null;
  }
  return async (row: RecordRules, event = actor.event) => {
    if (row.type_id !== null || row.profile_required !== 0) return false;
    const parsed = CheckInPolicySchema.safeParse(row.rules === null ? {} : JSON.parse(row.rules));
    if (!parsed.success || !daily(parsed.data)) return false;
    const version = active.get(row.template_id);
    if (!version) return false;
    const scan = await plain(row.template_id, row.template_version);
    if (!scan) return false;
    const current = await plain(row.template_id, version);
    if (
      !current ||
      current.actions[0]?.id !== scan.actions[0]?.id ||
      (actor.settings.defaultActionId && actor.settings.defaultActionId !== scan.actions[0]?.id)
    )
      return false;
    return mergeAcceptedLayers({
      org,
      template: scan.acceptedCodes,
      pass: parsed.data.acceptedCodes,
      scanner: actor.settings.checkIn?.acceptedCodes,
      event: event?.acceptedCodes,
    }).kinds.includes('basic-nfc');
  };
}

/** Check every distinct rule on a standalone issue batch, or the single issue being reconciled. */
export async function permitsIssuedRecords(
  ctx: ServiceContext,
  actor: ScanActor,
  catalog: string,
  now: number,
  issue?: string,
) {
  if (!(await tagsEnabled(ctx, actor.orgId))) return false;
  const rows = await recordRules(ctx.env.DB, actor.orgId, catalog, now, issue);
  if ((issue && rows.length !== 1) || rows.length > POLICY_LIMIT) return false;
  const allows = await recordRuleCheck(ctx, actor);
  for (const row of rows) if (!(await allows(row))) return false;
  return true;
}
