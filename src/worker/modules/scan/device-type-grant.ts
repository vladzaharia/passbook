import type { EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import type { DeviceType } from '../../../shared/scan-roles.ts';
import { exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import { entitled } from '../../platform/authority-entitled.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { cancelJobsOnDeviceChange, ringCancelledJobs, TAG_JOB_TABLE } from './device-job-cancel.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  scannerEpoch,
  sessionEpoch,
} from './repo-admin-grant.ts';
import { addTypeSwitch, type TypeSwitchWrite } from './repo-device-type.ts';

const CODES = {
  config: 'SCANNING_DEVICE_CHANGED',
  lineage: 'SCANNING_DEVICE_CHANGED',
  stale: 'SCANNING_DEVICE_CHANGED',
} as const;
const TABLES = ['scanners', 'scanning_devices', 'scanner_type_changes', TAG_JOB_TABLE] as const;

export interface TypeSwitchPlan {
  userId: string;
  authority: TenantPassWrite;
  orgId: string;
  sessionId: string;
  sessionEpoch: number;
  scannerEpoch: number;
  /** What the device row was when the admin's revision was read. */
  was: { role: string; kind: string; surface: string; name: string };
  /** The plan keys the target type needs; re-checked in the write. A Test grant waives the waivable ones. */
  gates: readonly EntitlementKey[];
  write: TypeSwitchWrite;
  arrangement: string | null;
}

/**
 * The switch as one atomic batch. Each check reads the state before the batch's writes, so any of these
 * moving since the service read it refuses the whole switch (409 `SCANNING_DEVICE_CHANGED`, or 403 for a plan):
 * the scanner's and the session's epochs, the scanner still of this org and mode, unrevoked, with the role,
 * kind and name read, its device row still in this session with the layout read, and the plan keys.
 */
export async function commitTypeSwitch(ctx: ServiceContext, p: TypeSwitchPlan): Promise<void> {
  const id = p.write.scannerId;
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.update',
    p.userId,
    p.authority,
    p.orgId,
    [
      scannerEpoch(id, p.scannerEpoch),
      sessionEpoch(p.sessionId, p.sessionEpoch),
      rowIs(
        'scanners',
        id,
        { device_role: p.was.role, kind: p.was.kind, revoked_at: null, name: p.was.name },
        'stale',
      ),
      exactlyOne('scanning_devices', {
        scanner_id: id,
        session_id: p.sessionId,
        surface: p.was.surface,
      }),
      ...p.gates.map((key) => entitled(key, undefined, { testWaived: true })),
    ],
    CODES,
    id,
    TABLES,
  );
  const cancelled = await cancelJobsOnDeviceChange(
    ctx,
    g,
    p.orgId,
    p.authority.mode,
    [id],
    'DEVICE_TYPE_CHANGED',
    'stale',
  );
  for (const statement of addTypeSwitch(g, p.write)) g.add(statement);
  g.add(
    audited(g, ctx, {
      orgId: p.orgId,
      ...adminActorOf(p.authority, p.userId),
      action: 'scanning.device_type_change',
      targetType: 'scanner',
      targetId: id,
      detail: { from: p.write.from, to: p.write.to as DeviceType, arrangement: p.arrangement },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique')
      throw new ConflictError(
        'This device changed. Reload its settings and try again.',
        'SCANNING_DEVICE_CHANGED',
      );
    throw error;
  }
  await ringCancelledJobs(ctx, cancelled);
}
