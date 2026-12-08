import type { z } from 'zod';
import type {
  DeviceTypeSwitch,
  DeviceTypeSwitchResultSchema,
} from '../../../shared/contracts/scan-device-type-switch.ts';
import { columnsOf, type DeviceType } from '../../../shared/scan-roles.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { deriveContextFor } from './derive-input.ts';
import { commitTypeSwitch } from './device-type-grant.ts';
import { classOf, type Prepared, prepareSwitch } from './device-type-prepare.ts';
import { switchWarnings } from './device-type-warnings.ts';
import { deviceView } from './device-view.ts';
import { kickScreen } from './live.ts';
import { lastIpPrefix } from './repo-device-type.ts';
import { getConsoleScanner } from './repo-scanners.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { readScannerScope } from './repo-scope.ts';
import {
  conflictsWithAllScope,
  projectedDeviceSettings,
  resolveSessionScope,
} from './scanning-session-dto.ts';
import { loadScanningSession } from './scanning-sessions.ts';

type Result = z.infer<typeof DeviceTypeSwitchResultSchema>;

/**
 * `POST /scanning-sessions/{id}/devices/{deviceId}/type`: an admin changes a paired device's type in place.
 * The credential stays; the role, layout, staff binding, help, push, kiosk handles and history change in one
 * grant (`device-type-grant.ts`). Order of refusal: not found, stale revision, kind, no-op, plan, capability,
 * arrangement, kiosk settings (`prepareSwitch`), then the grant re-checks epochs, the device row and the plan.
 */
export async function switchDeviceType(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  input: DeviceTypeSwitch,
  authority: TenantPassWrite,
): Promise<Result> {
  const parent = await loadScanningSession(ctx, sessionId);
  const scope = await resolveSessionScope(ctx, parent);
  const p = await prepareSwitch(ctx, parent, scope, id, input, {
    revision: input.revision,
    soft: input.dryRun === true,
  });
  if (input.dryRun || p.changesNothing)
    return resultOf(ctx, parent, id, p, input.dryRun === true ? p.refusal : null);
  const { device, scanner, from, to, wanted } = p;
  const now = ctx.clock.now();
  const nextOverrides = { ...p.stored };
  delete nextOverrides.display;
  if (wanted !== undefined && wanted !== 'auto') nextOverrides.display = { arrangement: wanted };
  if (classOf(to) === 'scan') delete nextOverrides.follows;
  await commitTypeSwitch(ctx, {
    userId,
    authority,
    orgId: parent.org_id,
    sessionId,
    sessionEpoch: parent.config_epoch,
    scannerEpoch: device.scanner_epoch,
    was: {
      role: device.device_role,
      kind: device.kind,
      surface: device.surface,
      name: device.name,
    },
    gates: p.needs,
    arrangement: wanted ?? null,
    write: {
      scannerId: id,
      historyId: ctx.ids.id(),
      sessionId,
      from,
      to,
      record: from !== to,
      kind: device.kind,
      unbind: classOf(from) !== classOf(to),
      settings: p.settingsOut,
      overrides: nextOverrides,
      effectiveSurface: columnsOf(to).surface,
      epochBefore: scanner.configEpoch,
      contactBefore: scanner.lastSeenAt,
      actorUserId: authority.kind === 'api_key' ? null : userId,
      now,
    },
  });
  await kickScreen(ctx, parent.org_id, parent.mode, id);
  const result = await resultOf(ctx, parent, id, p, null);
  return authority.kind === 'api_key' ? { ...result, adminName: null } : result;
}

/** A prepared device as the admin reads it, with what it will show and the soft warnings. */
export async function resultOf(
  ctx: ServiceContext,
  parent: Awaited<ReturnType<typeof loadScanningSession>>,
  id: string,
  p: Prepared,
  refusal: Result['refusal'],
  prefix?: string | null,
): Promise<Result> {
  const warnings = switchWarnings(
    p,
    prefix === undefined ? await lastIpPrefix(ctx.env.DB, parent.org_id, id) : prefix,
  );
  return view(ctx, parent, id, p.to, p.option, refusal, warnings);
}

/** The device as the admin reads it, with what it will show and the newest change's status. */
async function view(
  ctx: ServiceContext,
  parent: Awaited<ReturnType<typeof loadScanningSession>>,
  id: string,
  to: DeviceType,
  option: { fallback?: DeviceType; reason?: string } | undefined,
  refusal: Result['refusal'],
  warnings: Result['warnings'],
): Promise<Result> {
  const row = await scanningDeviceRow(ctx.env.DB, parent.org_id, id);
  const scanner = await getConsoleScanner(ctx.env.DB, id);
  if (!row || !scanner) throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  const scope = await resolveSessionScope(ctx, parent);
  const settings = projectedDeviceSettings(
    parent,
    row,
    scope,
    await deriveContextFor(ctx, parent.org_id, parent.mode, row),
  );
  const scannerScope = await readScannerScope(ctx.env.DB, scanner, null);
  const conflict = await conflictsWithAllScope(ctx, scanner, scope, settings);
  const dto = await deviceView(
    ctx,
    row,
    !scannerScope.valid || conflict ? { ...settings, acceptAllTemplates: false } : settings,
  );
  const reason = option?.reason;
  return {
    ...dto,
    typeStatus: dto.typeStatus ?? null,
    resolved: {
      type: to,
      shows: option?.fallback ?? to,
      reason: reason === 'operator-too-small' || reason === 'capability-unknown' ? reason : null,
    },
    warnings,
    refusal,
  };
}
