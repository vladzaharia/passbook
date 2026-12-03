import type { z } from 'zod';
import type { EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import type {
  DeviceTypeSwitch,
  DeviceTypeSwitchResultSchema,
} from '../../../shared/contracts/scan-device-type-switch.ts';
import { KioskDeviceSettingsSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { ScanDeviceOverridesSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { isArrangementKey } from '../../../shared/scan-arrangements.ts';
import { deviceTypeOptions } from '../../../shared/scan-device-types.ts';
import { columnsOf, type DeviceType, typeOf } from '../../../shared/scan-roles.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import {
  AppError,
  ConflictError,
  FeatureNotIncludedError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { checkKioskReferences, validateKioskSettings } from '../kiosk/settings.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { commitTypeSwitch } from './device-type-grant.ts';
import { kickScreen } from './live.ts';
import { latestTypeStatus } from './repo-device-type.ts';
import { getConsoleScanner } from './repo-scanners.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { readScannerScope } from './repo-scope.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import {
  conflictsWithAllScope,
  deviceDto,
  projectedDeviceSettings,
  resolveSessionScope,
} from './scanning-session-dto.ts';
import { loadScanningSession } from './scanning-sessions.ts';

type Result = z.infer<typeof DeviceTypeSwitchResultSchema>;
const CHANGED = 'This device changed. Reload its settings and try again.';
const GATE: Partial<Record<DeviceType, EntitlementKey>> = {
  operator: 'scanning.desk',
  customer: 'scanning.display',
  kiosk: 'scanning.selfCheckIn',
};
/** The staff-device class (Scanner, Operator) is one trust class; the others are their own. */
const classOf = (t: DeviceType) => (t === 'scanner' || t === 'operator' ? 'scan' : t);
const unsupported = (message: string, reason?: 'no-input') =>
  new AppError('DEVICE_TYPE_UNSUPPORTED', 422, message, reason ? { reason } : {});

/** A kiosk setting rule broken, as the one code the switch documents. */
const asSettingsInvalid = (error: unknown): never => {
  if (error instanceof ValidationError)
    throw new ValidationError(error.message, error.issues ?? [], 'KIOSK_SETTINGS_INVALID');
  throw error;
};

/**
 * `POST /scanning-sessions/{id}/devices/{deviceId}/type`: an admin changes a paired device's type in place.
 * The credential stays; the role, layout, staff binding, help, push, kiosk handles and history change in one
 * grant (`device-type-grant.ts`). Order of refusal: not found, stale revision, kind, no-op, plan, capability,
 * arrangement, kiosk settings, then the grant re-checks epochs, the device row and the plan.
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
  const device = await scanningDeviceRow(ctx.env.DB, parent.org_id, id);
  if (!device || device.session_id !== sessionId || device.revoked_at !== null)
    throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  if (input.revision !== deviceConfigRevision(device))
    throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  const scanner = await getConsoleScanner(ctx.env.DB, id);
  const from = typeOf(device.device_role, device.surface);
  if (!scanner || scanner.mode !== parent.mode || device.mode !== parent.mode || !from)
    throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  const to = input.type;
  const stored = ScanDeviceOverridesSchema.safeParse(JSON.parse(device.overrides));
  if (!stored.success)
    throw new ValidationError(
      'Correct this device’s settings first.',
      [],
      'SCANNING_FOLLOWS_INVALID',
    );
  const same = stored.data.display?.arrangement;
  const wanted = input.arrangement ?? (to === 'scanner' || to === 'operator' ? same : undefined);
  const storedSettings = JSON.parse(device.settings) as Record<string, unknown>;
  const refuse = async (): Promise<DeviceTypeResolved> => {
    if (device.kind === 'terminal' && to !== 'scanner' && to !== 'operator')
      throw unsupported('A terminal is a Scanner or an Operator.');
    if (scanner.ownership === 'personal' && classOf(to) !== 'scan')
      throw unsupported('A personal device stays a Scanner or an Operator.');
    const key = GATE[to];
    if (key && from !== to && !(await entitledIn(ctx, parent.org_id, key, parent.mode)))
      throw new FeatureNotIncludedError(key, featureNotIncluded(key));
    if (wanted !== undefined && !isArrangementKey(wanted))
      throw unsupported('Unknown arrangement.');
    if (wanted !== undefined && wanted !== 'auto' && classOf(to) !== 'scan')
      throw unsupported('This type has one arrangement.');
    const caps = readStoredCapabilities(device.capabilities, (issue) =>
      ctx.log.warn('scan.device_caps_unreadable', { code: 'SCAN_DEVICE_CAPS_UNREADABLE', issue }),
    );
    const options = deviceTypeOptions(await entitlementsOf(ctx, parent.org_id), parent.mode, caps);
    const option = options.find((o) => o.type === to);
    if (option?.reason === 'no-input')
      throw unsupported('This device reported no camera or reader.', 'no-input');
    return { option };
  };
  type DeviceTypeResolved = { option: ReturnType<typeof deviceTypeOptions>[number] | undefined };
  let kioskNext: z.infer<typeof KioskDeviceSettingsSchema> | undefined;
  let kioskStored: z.infer<typeof KioskDeviceSettingsSchema> | undefined;
  const scope = await resolveSessionScope(ctx, parent);
  const checked = async (): Promise<DeviceTypeResolved> => {
    const r = await refuse();
    if (to === 'kiosk') {
      const parsed = KioskDeviceSettingsSchema.safeParse(storedSettings.kiosk);
      if (parsed.success) kioskStored = parsed.data;
      if (input.kiosk === undefined && !parsed.success)
        throw storedSettings.kiosk === undefined
          ? new ValidationError('Add kiosk settings first.', [], 'KIOSK_SETTINGS_REQUIRED')
          : new ValidationError(
              'Correct this kiosk’s settings first.',
              [],
              'KIOSK_SETTINGS_INVALID',
            );
      kioskNext = input.kiosk ?? kioskStored;
      if (kioskNext) {
        const next = kioskNext;
        try {
          validateKioskSettings(next, scope);
          await checkKioskReferences(
            ctx,
            parent.org_id,
            parent.mode,
            next,
            kioskStored?.walkIn?.templateId,
            kioskStored?.walkIn?.agreementIds,
          );
        } catch (error) {
          asSettingsInvalid(error);
        }
        if (
          next.entries.walkIn &&
          !(await entitledIn(ctx, parent.org_id, 'scanning.kioskWalkIn', parent.mode))
        )
          throw new FeatureNotIncludedError(
            'scanning.kioskWalkIn',
            featureNotIncluded('scanning.kioskWalkIn'),
          );
      }
    }
    return r;
  };
  const changesNothing =
    from === to && (wanted ?? undefined) === (same ?? undefined) && input.kiosk === undefined;
  let resolved: DeviceTypeResolved = { option: undefined };
  let refusal: Result['refusal'] = null;
  try {
    resolved = await checked();
  } catch (error) {
    if (!input.dryRun || !(error instanceof AppError)) throw error;
    refusal = refusalOf(error);
    if (!refusal) throw error;
  }
  if (input.dryRun || changesNothing)
    return view(ctx, parent, id, to, resolved, refusal, input.dryRun === true);
  const now = ctx.clock.now();
  const nextOverrides = { ...stored.data };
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
    gates: [
      ...(from !== to && GATE[to] ? [GATE[to] as EntitlementKey] : []),
      ...(kioskNext?.entries.walkIn ? (['scanning.kioskWalkIn'] as const) : []),
    ],
    arrangement: wanted ?? null,
    write: {
      scannerId: id,
      historyId: ctx.ids.id(),
      sessionId,
      from,
      to,
      record: from !== to,
      kind: device.kind,
      unbind: classOf(from) !== classOf(to) && scanner.staffId !== null,
      settings:
        input.kiosk === undefined || to !== 'kiosk'
          ? undefined
          : JSON.stringify({ ...storedSettings, kiosk: kioskNext }),
      overrides: nextOverrides,
      effectiveSurface: columnsOf(to).surface,
      epochBefore: scanner.configEpoch,
      contactBefore: scanner.lastSeenAt,
      actorUserId: authority.kind === 'api_key' ? null : userId,
      now,
    },
  });
  await kickScreen(ctx, parent.org_id, parent.mode, id);
  const result = await view(ctx, parent, id, to, resolved, null, false);
  return authority.kind === 'api_key' ? { ...result, adminName: null } : result;
}

const REFUSALS = [
  'DEVICE_TYPE_UNSUPPORTED',
  'KIOSK_SETTINGS_REQUIRED',
  'KIOSK_SETTINGS_INVALID',
  'FEATURE_NOT_INCLUDED',
  'SCANNING_DEVICE_CHANGED',
] as const;
function refusalOf(error: AppError): Result['refusal'] {
  const code = REFUSALS.find((c) => c === error.code);
  if (!code) return null;
  return {
    code,
    ...(error.reason === 'no-input' ? { reason: 'no-input' as const } : {}),
    ...(error.feature && /^scanning\.(desk|display|selfCheckIn)$/.test(error.feature)
      ? { plan: error.feature as 'scanning.desk' | 'scanning.display' | 'scanning.selfCheckIn' }
      : {}),
  };
}

/** The device as the admin reads it, with what it will show and the newest change's status. */
async function view(
  ctx: ServiceContext,
  parent: Awaited<ReturnType<typeof loadScanningSession>>,
  id: string,
  to: DeviceType,
  resolved: { option: { fallback?: DeviceType; reason?: string } | undefined },
  refusal: Result['refusal'],
  dry: boolean,
): Promise<Result> {
  const row = await scanningDeviceRow(ctx.env.DB, parent.org_id, id);
  const scanner = await getConsoleScanner(ctx.env.DB, id);
  if (!row || !scanner) throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  const scope = await resolveSessionScope(ctx, parent);
  const settings = projectedDeviceSettings(parent, row, scope);
  const scannerScope = await readScannerScope(ctx.env.DB, scanner, null);
  const conflict = await conflictsWithAllScope(ctx, scanner, scope, settings);
  const dto = deviceDto(
    row,
    ctx.clock.now(),
    !scannerScope.valid || conflict ? { ...settings, acceptAllTemplates: false } : settings,
  );
  const reason = resolved.option?.reason;
  const warnings: Result['warnings'] = [];
  if (reason === 'operator-too-small' || reason === 'capability-unknown')
    warnings.push({ code: reason });
  return {
    ...dto,
    typeStatus: await latestTypeStatus(ctx.env.DB, parent.org_id, id),
    resolved: {
      type: to,
      shows: resolved.option?.fallback ?? to,
      reason: reason === 'operator-too-small' || reason === 'capability-unknown' ? reason : null,
    },
    warnings: dry ? warnings : warnings,
    refusal,
  };
}
