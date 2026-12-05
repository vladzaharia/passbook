import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import {
  type CreateScanningDeviceSchema,
  type ScanDeviceOverrides,
  ScanDeviceOverridesSchema,
  type UpdateScanningDeviceSchema,
} from '../../../shared/contracts/scanning-sessions.ts';
import { roleOfStoredSurface, storedSurfaceFor } from '../../../shared/scan-surfaces.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { getUser } from '../users/repo.ts';
import { resolveFollows } from './device-follows.ts';
import { hasStaffFields, staffFieldPatch } from './device-staff-fields.ts';
import { planScanningDevice, scanningDeviceStatements } from './device-statements.ts';
import { deviceView } from './device-view.ts';
import { kickScreen } from './live.ts';
import { deskChecks } from './live-features.ts';
import { ownDeviceKeys } from './own-device-keys.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  scannerEpoch,
  sessionEpoch,
} from './repo-admin-grant.ts';
import { assertAdminConfigurationAuthority } from './repo-scanner-configuration-authority.ts';
import { addScannerPatch, getConsoleScanner } from './repo-scanners.ts';
import {
  addLinkedDeviceRole,
  addScanningDeviceUpdate,
  adminScanningDevice,
  scanningDeviceRow,
  scanningDeviceRows,
} from './repo-scanning-devices.ts';
import { readScannerScope } from './repo-scope.ts';
import {
  refuseScreenLayout,
  refuseStaffFields,
  refuseTypeChange,
} from './scanning-device-guards.ts';
import {
  conflictsWithAllScope,
  deviceConfigRevision,
  effectiveSessionSettings,
  projectedDeviceSettings,
  resolveSessionScope,
} from './scanning-session-dto.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { newCapture, slotChecks } from './setup-capture.ts';
import { issuePairing, SETUP_CODES, setupConflict } from './setup-statements.ts';

export { revokeScanner } from './scanning-device-revocation.ts';

const DEVICE_CODES = {
  config: 'SCANNING_DEVICE_CHANGED',
  lineage: 'SCANNING_DEVICE_CHANGED',
  stale: 'SCANNING_DEVICE_CHANGED',
} as const;

export async function createScanningDevice(
  ctx: ServiceContext,
  userId: string,
  _mode: Mode,
  sessionId: string,
  input: z.infer<typeof CreateScanningDeviceSchema>,
  origin: string,
  authority: TenantPassWrite,
  admin?: { userId: string; deviceKey: string },
  ip: string | null = null,
  /** Called right after the commit: what follows reads, and a failure there keeps a code's charge. */
  committed: () => void = () => {},
) {
  refuseStaffFields(input);
  const parent = await loadScanningSession(ctx, sessionId);
  const capture = newCapture({
    userId,
    authority,
    orgId: parent.org_id,
    mode: parent.mode,
    origin,
    ip,
  });
  // A key makes the code in the same batch (`scanning:admin` only); a write key makes none.
  const key = authority.kind === 'api_key';
  const pairNow = key && authority.scope === 'scanning:admin';
  const { plan, scope } = await planScanningDevice(ctx, parent, input, capture, admin, pairNow);
  const g = adminGrant(
    ctx,
    'org_mode.scan.setup.create',
    userId,
    authority,
    parent.org_id,
    [...slotChecks(capture), ...plan.checks],
    SETUP_CODES,
    plan.id,
  );
  const made = scanningDeviceStatements(g, ctx, plan, capture);
  try {
    await g.commit();
  } catch (error) {
    setupConflict(error);
  }
  committed();
  const pairing = key ? made.pairing : await issuePairing(ctx, capture, plan.input, made.id);
  const row = await scanningDeviceRow(ctx.env.DB, parent.org_id, made.id);
  if (!row) throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  const view = await deviceView(ctx, row, projectedDeviceSettings(parent, row, scope));
  return { ...(key ? { ...view, adminName: null } : view), pairing };
}
export async function updateScanningDevice(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  input: z.infer<typeof UpdateScanningDeviceSchema>,
  authority: TenantPassWrite,
) {
  const parent = await loadScanningSession(ctx, sessionId);
  const device = await scanningDeviceRow(ctx.env.DB, parent.org_id, id);
  if (!device || device.session_id !== sessionId || device.revoked_at !== null)
    throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  refuseScreenLayout(device.device_role, input);
  refuseTypeChange(device, input);
  const staff = hasStaffFields(input)
    ? await staffFieldPatch(ctx.env.DB, device, input)
    : { patch: {}, checks: [] };
  if (input.revision !== undefined && input.revision !== deviceConfigRevision(device))
    throw new ConflictError(
      'This device changed. Reload its settings and try again.',
      'SCANNING_DEVICE_CHANGED',
    );
  const scanner = await getConsoleScanner(ctx.env.DB, id);
  if (!scanner || scanner.mode !== parent.mode)
    throw new ConflictError(
      'This device changed. Reload its settings and try again.',
      'SCANNING_DEVICE_CHANGED',
    );
  const surface = input.surface ?? device.surface;
  const caps =
    input.surface !== undefined
      ? readStoredCapabilities(device.capabilities, (issue) =>
          ctx.log.warn('scan.device_caps_unreadable', {
            code: 'SCAN_DEVICE_CAPS_UNREADABLE',
            issue,
          }),
        )
      : null;
  const effective =
    input.surface === undefined ? device.effective_surface : storedSurfaceFor(surface, caps);
  const effectiveRole = roleOfStoredSurface(effective);
  if (effectiveRole === null)
    throw new ValidationError('This layout is not supported.', [], 'SCAN_SURFACE_UNSUPPORTED');
  if (input.surface !== undefined && device.kind === 'terminal' && effectiveRole !== 'scan')
    throw new ValidationError(
      'A terminal cannot be used as a display.',
      [],
      'SCAN_SURFACE_UNSUPPORTED',
    );
  const storedParsed = ScanDeviceOverridesSchema.safeParse(JSON.parse(device.overrides));
  if (!storedParsed.success && input.overrides === undefined)
    throw new ValidationError(
      'Correct this device’s settings first.',
      [],
      'SCANNING_FOLLOWS_INVALID',
    );
  const storedOverrides: ScanDeviceOverrides = storedParsed.success ? storedParsed.data : {};
  const overrides = resolveFollows(
    input.overrides ?? storedOverrides,
    effectiveRole,
    await scanningDeviceRows(ctx.env.DB, parent.org_id, parent.id),
    storedOverrides.follows ?? [],
  );
  const scope = await resolveSessionScope(ctx, parent);
  const parentSettings = input.overrides === undefined ? null : effectiveSessionSettings(parent);
  if (input.overrides !== undefined && !parentSettings)
    throw new ValidationError(
      'Correct this scanning session’s settings first.',
      [],
      'SCANNING_SESSION_SETTINGS_INVALID',
    );
  const settings = parentSettings
    ? ScannerSettingsSchema.parse({
        ...parentSettings,
        ...overrides,
        ...(scope.restricted ? { acceptAllTemplates: false } : {}),
      })
    : null;
  // The schema strips the device's own kiosk settings; they stay on every row.
  const kept = settings ? ownDeviceKeys(device, ctx.log) : {};
  if (kept === null)
    throw new ValidationError(
      'This device’s settings are unreadable. Set a screen’s networks, or pair the device again.',
      [],
      'SCREEN_SETTINGS_INVALID',
    );
  const now = ctx.clock.now();
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.update',
    userId,
    authority,
    parent.org_id,
    [
      scannerEpoch(id, device.scanner_epoch),
      sessionEpoch(parent.id, parent.config_epoch),
      ...deskChecks(input.surface === 'operator'),
      ...staff.checks,
      ...(input.revision === undefined
        ? []
        : [rowIs('scanners', id, { name: device.name }, 'stale')]),
    ],
    DEVICE_CODES,
    id,
  );
  if ([input.surface, input.overrides, input.input, input.nfcReader].some((v) => v !== undefined))
    addScanningDeviceUpdate(g, id, surface, effective, overrides, input.input, input.nfcReader);
  addScannerPatch(
    g,
    id,
    {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(settings ? { settings: JSON.stringify({ ...settings, ...kept }) } : {}),
      ...staff.patch,
    },
    now,
  );
  if (input.surface !== undefined) addLinkedDeviceRole(g, id, scanner.kind, effectiveRole, now);
  g.add(
    audited(g, ctx, {
      orgId: parent.org_id,
      ...adminActorOf(authority, userId),
      action: 'scanning.device_update',
      targetType: 'scanner',
      targetId: id,
      detail: {
        surface,
        input: input.input,
        nfcReader: input.nfcReader,
        ownership: input.ownership,
        personalStaffId: input.personalStaffId,
        signInCeiling: input.signInCeiling,
        alerts: input.alerts,
        coverage: input.coverage?.length,
      },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique')
      throw new ConflictError(
        'This device changed or its name is already in use. Reload its settings and try again.',
        'SCANNING_DEVICE_CHANGED',
      );
    throw error;
  }
  await kickScreen(ctx, parent.org_id, parent.mode, id);
  const next = await scanningDeviceRow(ctx.env.DB, parent.org_id, id);
  if (!next) throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  const nextSettings = projectedDeviceSettings(parent, next, scope);
  const scannerScope = await readScannerScope(ctx.env.DB, scanner, null);
  const conflict = await conflictsWithAllScope(ctx, scanner, scope, nextSettings);
  const view = await deviceView(
    ctx,
    next,
    !scannerScope.valid || conflict ? { ...nextSettings, acceptAllTemplates: false } : nextSettings,
  );
  // Keys get ids, not the admin's name.
  return authority.kind === 'api_key' ? { ...view, adminName: null } : view;
}
export async function joinAdminScanningSession(
  ctx: ServiceContext,
  userId: string,
  _mode: Mode,
  input: { sessionId: string; deviceKey: string },
  origin: string,
  authority: TenantPassWrite,
) {
  const parent = await loadScanningSession(ctx, input.sessionId);
  const existing = await adminScanningDevice(
    ctx.env.DB,
    parent.org_id,
    parent.id,
    userId,
    input.deviceKey,
  );
  if (parent.status !== 'active')
    throw new ConflictError(
      'Resume the scanning session before joining.',
      'SCANNING_SESSION_PAUSED',
    );
  let id = existing?.scanner_id;
  if (!id) {
    const user = await getUser(ctx.env.DB, userId);
    const suffix = ctx.ids.id().slice(-6);
    try {
      const made = await createScanningDevice(
        ctx,
        userId,
        parent.mode,
        parent.id,
        {
          name: `${(user?.name ?? 'Administrator').slice(0, 31)} · ${suffix}`,
          deviceRole: 'scan',
          surface: 'phone',
          overrides: {},
        },
        origin,
        authority,
        { userId, deviceKey: input.deviceKey },
      );
      id = made.id;
    } catch (error) {
      const concurrent =
        error instanceof ConflictError
          ? await adminScanningDevice(ctx.env.DB, parent.org_id, parent.id, userId, input.deviceKey)
          : null;
      if (!concurrent) throw error;
      id = concurrent.scanner_id;
    }
  }
  await assertAdminConfigurationAuthority(ctx.env.DB, parent.org_id, {
    kind: 'admin',
    userId,
    authority,
    now: ctx.clock.now(),
  });
  return { setupId: id, orgId: parent.org_id, mode: parent.mode, timeZone: parent.time_zone };
}
