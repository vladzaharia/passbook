import type { EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import type { DeviceType } from '../../../shared/scan-roles.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { entitled } from '../../platform/authority-entitled.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { cancelJobsOnDeviceChange, ringCancelledJobs, TAG_JOB_TABLE } from './device-job-cancel.ts';
import { adminActorOf, adminGrant, audited, sessionEpoch } from './repo-admin-grant.ts';
import { addFencedTypeSwitch, type TypeSwitchWrite } from './repo-device-type.ts';

const CODES = { config: 'SCANNING_DEVICE_CHANGED', lineage: 'SCANNING_DEVICE_CHANGED' } as const;
const TABLES = ['scanners', 'scanning_devices', 'scanner_type_changes', TAG_JOB_TABLE] as const;

export interface BulkDevicePlan {
  /** What the device row was when it was read: epoch, role, kind, name and layout. */
  was: { epoch: number; role: string; kind: string; surface: string; name: string };
  write: TypeSwitchWrite;
  arrangement: string | null;
}

export interface TypeBulkPlan {
  userId: string;
  authority: TenantPassWrite;
  orgId: string;
  sessionId: string;
  sessionEpoch: number;
  /** The plan keys any switched device needs, re-checked in the write. */
  gates: readonly EntitlementKey[];
  devices: readonly BulkDevicePlan[];
}

/**
 * Every device's fence as one check, one bind for any count: each is still in this org and mode, unrevoked,
 * at the epoch, role, kind and name read, with its device row in this session at the layout read.
 */
const devicesUnchanged = (sessionId: string, devices: readonly BulkDevicePlan[]) =>
  tenantCheck(
    'config',
    `NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
      SELECT 1 FROM scanners s WHERE s.id = json_extract(j.value, '$.id')
        AND s.org_id = {org} AND s.mode = {mode} AND s.revoked_at IS NULL
        AND s.config_epoch = json_extract(j.value, '$.epoch')
        AND s.device_role = json_extract(j.value, '$.role')
        AND s.kind = json_extract(j.value, '$.kind')
        AND s.name = json_extract(j.value, '$.name')
        AND (SELECT count(*) FROM scanning_devices d WHERE d.scanner_id = s.id
          AND d.org_id = {org} AND d.mode = {mode} AND d.session_id = ?
          AND d.surface = json_extract(j.value, '$.surface')) = 1))`,
    [
      JSON.stringify(devices.map((d) => ({ id: d.write.scannerId, ...d.was, session: sessionId }))),
      sessionId,
    ],
  );

/**
 * The bulk switch as one atomic batch: one grant, the session's epoch, every device's fence and the plan
 * keys checked against the state before any write, then each device's switch and its own audit entry. Any
 * of them moving since the read refuses the whole batch (409 `SCANNING_DEVICE_CHANGED`, or 403 for a plan).
 */
export async function commitTypeSwitchBatch(ctx: ServiceContext, p: TypeBulkPlan): Promise<void> {
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.update',
    p.userId,
    p.authority,
    p.orgId,
    [
      sessionEpoch(p.sessionId, p.sessionEpoch),
      devicesUnchanged(p.sessionId, p.devices),
      ...p.gates.map((key) => entitled(key, undefined, { testWaived: true })),
    ],
    CODES,
    p.sessionId,
    TABLES,
  );
  const cancelled = await cancelJobsOnDeviceChange(
    ctx,
    g,
    p.orgId,
    p.authority.mode,
    p.devices.map((d) => d.write.scannerId),
    'DEVICE_TYPE_CHANGED',
    'lineage',
  );
  for (const d of p.devices) {
    for (const statement of addFencedTypeSwitch(g, d.write)) g.add(statement);
    g.add(
      audited(g, ctx, {
        orgId: p.orgId,
        ...adminActorOf(p.authority, p.userId),
        action: 'scanning.device_type_change',
        targetType: 'scanner',
        targetId: d.write.scannerId,
        detail: { from: d.write.from, to: d.write.to as DeviceType, arrangement: d.arrangement },
      }),
    );
  }
  try {
    await g.commit();
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique')
      throw new ConflictError('A device changed. Reload and try again.', 'SCANNING_DEVICE_CHANGED');
    throw error;
  }
  await ringCancelledJobs(ctx, cancelled);
}
