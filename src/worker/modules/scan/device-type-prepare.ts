import type { z } from 'zod';
import type {
  DeviceTypeSwitchResultSchema,
  DeviceTypeWarningCodeSchema,
} from '../../../shared/contracts/scan-device-type-switch.ts';
import {
  type KioskDeviceSettings,
  KioskDeviceSettingsSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import { screenNetworkOf } from '../../../shared/contracts/scan-screen-network.ts';
import { ScanDeviceOverridesSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { isArrangementKey } from '../../../shared/scan-arrangements.ts';
import { deviceTypeOptions } from '../../../shared/scan-device-types.ts';
import { type DeviceType, typeOf } from '../../../shared/scan-roles.ts';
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
import { switchNeeds } from './device-type-needs.ts';
import { carryNetwork } from './device-type-network.ts';
import { getConsoleScanner } from './repo-scanners.ts';
import { type ScanningDeviceRow, scanningDeviceRow } from './repo-scanning-devices.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import type { ResolvedSessionScope } from './scanning-session-dto.ts';

type Result = z.infer<typeof DeviceTypeSwitchResultSchema>;
export type Refusal = NonNullable<Result['refusal']>;
export type WarningCode = z.infer<typeof DeviceTypeWarningCodeSchema>;
export type Option = ReturnType<typeof deviceTypeOptions>[number];

export const CHANGED = 'This device changed. Reload its settings and try again.';
/** The staff-device class (Scanner, Operator) is one trust class; the others are their own. */
export const classOf = (t: DeviceType) => (t === 'scanner' || t === 'operator' ? 'scan' : t);
const unsupported = (message: string, reason?: 'no-input') =>
  new AppError('DEVICE_TYPE_UNSUPPORTED', 422, message, reason ? { reason } : {});

/** A kiosk setting rule broken, as the one code the switch documents. */
const asSettingsInvalid = (error: unknown): never => {
  if (error instanceof ValidationError)
    throw new ValidationError(error.message, error.issues ?? [], 'KIOSK_SETTINGS_INVALID');
  throw error;
};

const REFUSALS = [
  'DEVICE_TYPE_UNSUPPORTED',
  'KIOSK_SETTINGS_REQUIRED',
  'KIOSK_SETTINGS_INVALID',
  'SCREEN_SETTINGS_INVALID',
  'FEATURE_NOT_INCLUDED',
  'SCANNING_DEVICE_CHANGED',
] as const;
export function refusalOf(error: AppError): Result['refusal'] {
  const code = REFUSALS.find((c) => c === error.code);
  if (!code) return null;
  return {
    code,
    ...(error.removedReason === 'no-input' ? { reason: 'no-input' as const } : {}),
    ...(error.feature && /^scanning\.(desk|display|selfCheckIn)$/.test(error.feature)
      ? { plan: error.feature as 'scanning.desk' | 'scanning.display' | 'scanning.selfCheckIn' }
      : {}),
  };
}

export interface SwitchBody {
  type: DeviceType;
  arrangement?: string | undefined;
  kiosk?: KioskDeviceSettings | undefined;
}

/** Everything the switch and its dry run read about one device, and why it would be refused. */
export interface Prepared {
  device: ScanningDeviceRow;
  scanner: NonNullable<Awaited<ReturnType<typeof getConsoleScanner>>>;
  from: DeviceType;
  to: DeviceType;
  stored: ReturnType<typeof ScanDeviceOverridesSchema.parse>;
  same: string | undefined;
  wanted: string | undefined;
  storedSettings: Record<string, unknown>;
  kioskNext: KioskDeviceSettings | undefined;
  /** The body carried kiosk settings to store. */
  kioskGiven: boolean;
  /** The settings JSON the switch stores (kiosk settings sent, a network lock carried), or undefined. */
  settingsOut: string | undefined;
  storedKioskOk: boolean;
  needs: ReturnType<typeof switchNeeds>;
  changesNothing: boolean;
  option: Option | undefined;
  caps: ReturnType<typeof readStoredCapabilities>;
  refusal: Refusal | null;
  referenceMissing: boolean;
}

/**
 * Reads one device against a switch body and runs every refusal in order: not found, stale revision (when
 * given), kind, plan, capability, arrangement, kiosk settings. `soft` returns a refusal instead of throwing
 * it (the dry run, the bulk switch); a missing or changed device always throws.
 */
export async function prepareSwitch(
  ctx: ServiceContext,
  parent: ScanningSessionRow,
  scope: ResolvedSessionScope,
  id: string,
  input: SwitchBody,
  opts: { revision?: number; soft: boolean },
): Promise<Prepared> {
  const device = await scanningDeviceRow(ctx.env.DB, parent.org_id, id);
  if (!device || device.session_id !== parent.id || device.revoked_at !== null)
    throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  if (opts.revision !== undefined && opts.revision !== deviceConfigRevision(device))
    throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  const scanner = await getConsoleScanner(ctx.env.DB, id);
  const from = scanner ? typeOf(device.device_role, device.surface) : null;
  const to = input.type;
  if (!scanner || scanner.mode !== parent.mode || device.mode !== parent.mode || !from)
    throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  const parsed = ScanDeviceOverridesSchema.safeParse(JSON.parse(device.overrides));
  if (!parsed.success)
    throw new ValidationError(
      'Correct this device’s settings first.',
      [],
      'SCANNING_FOLLOWS_INVALID',
    );
  const stored = parsed.data;
  const same = stored.display?.arrangement;
  const wanted = input.arrangement ?? (to === 'scanner' || to === 'operator' ? same : undefined);
  const storedRaw: unknown = JSON.parse(device.settings);
  // A value that is not an object holds no lock: treat it as empty settings.
  const storedSettings =
    typeof storedRaw === 'object' && storedRaw !== null && !Array.isArray(storedRaw)
      ? (storedRaw as Record<string, unknown>)
      : {};
  const storedKiosk = KioskDeviceSettingsSchema.safeParse(storedSettings.kiosk);
  const kioskStored = storedKiosk.success ? storedKiosk.data : undefined;
  const kioskNext = to === 'kiosk' ? (input.kiosk ?? kioskStored) : undefined;
  const needs = switchNeeds(from, to, kioskNext, wanted);
  const caps = readStoredCapabilities(device.capabilities, (issue) =>
    ctx.log.warn('scan.device_caps_unreadable', { code: 'SCAN_DEVICE_CAPS_UNREADABLE', issue }),
  );
  let option: Option | undefined;
  let referenceMissing = false;
  const check = async () => {
    if (device.kind === 'terminal' && to !== 'scanner' && to !== 'operator')
      throw unsupported('A terminal is a Scanner or an Operator.');
    if (scanner.ownership === 'personal' && classOf(to) !== 'scan')
      throw unsupported('A personal device stays a Scanner or an Operator.');
    if (wanted !== undefined && !isArrangementKey(wanted))
      throw unsupported('Unknown arrangement.');
    if (wanted !== undefined && wanted !== 'auto' && classOf(to) !== 'scan')
      throw unsupported('This type has one arrangement.');
    for (const key of needs)
      if (!(await entitledIn(ctx, parent.org_id, key, parent.mode)))
        throw new FeatureNotIncludedError(key, featureNotIncluded(key));
    const options = deviceTypeOptions(await entitlementsOf(ctx, parent.org_id), parent.mode, caps);
    option = options.find((o) => o.type === to);
    if (option?.reason === 'no-input')
      throw unsupported('This device reported no camera or reader.', 'no-input');
    if (to !== 'kiosk') return;
    if (screenNetworkOf(JSON.stringify(storedSettings)) === null)
      throw new ValidationError(
        'Correct this screen’s networks first.',
        [],
        'SCREEN_SETTINGS_INVALID',
      );
    if (input.kiosk === undefined && !storedKiosk.success)
      throw storedSettings.kiosk === undefined
        ? new ValidationError('Add kiosk settings first.', [], 'KIOSK_SETTINGS_REQUIRED')
        : new ValidationError('Correct this kiosk’s settings first.', [], 'KIOSK_SETTINGS_INVALID');
    if (!kioskNext) return;
    try {
      validateKioskSettings(kioskNext, scope);
      try {
        await checkKioskReferences(
          ctx,
          parent.org_id,
          parent.mode,
          kioskNext,
          kioskStored?.walkIn?.templateId,
          kioskStored?.walkIn?.agreementIds,
        );
      } catch (error) {
        referenceMissing =
          error instanceof AppError &&
          (error.code === 'KIOSK_WALK_IN_TEMPLATE' || error.code === 'KIOSK_AGREEMENT_MISSING');
        throw error;
      }
    } catch (error) {
      asSettingsInvalid(error);
    }
  };
  let refusal: Refusal | null = null;
  try {
    await check();
  } catch (error) {
    if (!opts.soft || !(error instanceof AppError)) throw error;
    refusal = refusalOf(error);
    if (!refusal) throw error;
  }
  const kioskGiven = input.kiosk !== undefined;
  const carried = carryNetwork(to, storedSettings, kioskStored, kioskNext, kioskGiven);
  const settingsOut =
    carried ??
    (!kioskGiven || to !== 'kiosk' ? undefined : { ...storedSettings, kiosk: kioskNext });
  return {
    device,
    scanner,
    from,
    to,
    stored,
    same,
    wanted,
    storedSettings,
    kioskNext,
    kioskGiven,
    settingsOut: settingsOut === undefined ? undefined : JSON.stringify(settingsOut),
    storedKioskOk: storedKiosk.success,
    needs,
    changesNothing:
      from === to &&
      (wanted ?? undefined) === (same ?? undefined) &&
      (input.kiosk === undefined ||
        (to === 'kiosk' && JSON.stringify(kioskNext) === JSON.stringify(storedSettings.kiosk))),
    option,
    caps,
    refusal,
    referenceMissing,
  };
}
