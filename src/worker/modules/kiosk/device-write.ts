import { KioskDeviceSettingsSchema } from '../../../shared/contracts/scan-kiosk.ts';
import type { KioskCreate, KioskUpdate } from '../../../shared/contracts/scan-kiosk-admin.ts';
import { CreateScanningDeviceSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { deriveContextFor } from '../scan/derive-input.ts';
import { planScanningDevice, scanningDeviceStatements } from '../scan/device-statements.ts';
import { deviceView } from '../scan/device-view.ts';
import { kickScreen } from '../scan/live.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  scannerEpoch,
  sessionEpoch,
} from '../scan/repo-admin-grant.ts';
import { addScannerPatch } from '../scan/repo-scanners.ts';
import { scanningDeviceRow } from '../scan/repo-scanning-devices.ts';
import {
  deviceConfigRevision,
  projectedDeviceSettings,
  resolveSessionScope,
} from '../scan/scanning-session-dto.ts';
import { loadScanningSession } from '../scan/scanning-sessions.ts';
import { newCapture, slotChecks } from '../scan/setup-capture.ts';
import { issuePairing, SETUP_CODES, setupConflict } from '../scan/setup-statements.ts';
import { kioskOf } from './control.ts';
import { enqueueKioskLookupBackfill } from './jobs.ts';
import { checkKioskReferences, requireKioskGates, validateKioskSettings } from './settings.ts';

// The setup types list the creatable roles; a kiosk is stored as one by this module only.
const kioskRole = 'kiosk' as unknown as 'scan';
const CHANGED = 'This device changed. Reload its settings and try again.';
const CODES = {
  config: 'SCANNING_DEVICE_CHANGED',
  lineage: 'SCANNING_DEVICE_CHANGED',
  stale: 'SCANNING_DEVICE_CHANGED',
} as const;

/** A kiosk: planned as a Staff device (the shared setup rules), then stored with its role and `settings.kiosk`. */
export async function createKioskDevice(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  input: KioskCreate,
  origin: string,
  authority: TenantPassWrite,
  ip: string | null,
  committed: () => void,
) {
  if (input.nfcReader !== undefined || input.input !== undefined)
    throw new ValidationError(
      'A kiosk takes its name and kiosk settings.',
      [],
      'KIOSK_FIELDS_UNAVAILABLE',
    );
  const parent = await loadScanningSession(ctx, sessionId);
  await requireKioskGates(ctx, parent.org_id, parent.mode, input.kiosk);
  const capture = newCapture({
    userId,
    authority,
    orgId: parent.org_id,
    mode: parent.mode,
    origin,
    ip,
  });
  const key = authority.kind === 'api_key';
  const pairNow = key && authority.scope === 'scanning:admin';
  const base = CreateScanningDeviceSchema.parse({
    ...(input.name ? { name: input.name } : {}),
    deviceRole: 'scan',
    surface: 'phone',
  });
  const { plan, scope } = await planScanningDevice(ctx, parent, base, capture, undefined, pairNow);
  validateKioskSettings(input.kiosk, scope);
  await checkKioskReferences(ctx, parent.org_id, parent.mode, input.kiosk);
  const stored = { ...plan.settings, kiosk: input.kiosk };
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
  // The role goes into the insert: a `require: 'one'` update of a row made in the same batch fails
  // its lineage check, which a grant runs before any of the batch's writes.
  const made = scanningDeviceStatements(
    g,
    ctx,
    { ...plan, settings: stored, input: { ...plan.input, deviceRole: kioskRole } },
    capture,
  );
  g.add(
    audited(g, ctx, {
      orgId: parent.org_id,
      ...adminActorOf(authority, userId, ip),
      action: 'scan.kiosk.create',
      targetType: 'scanner',
      targetId: plan.id,
      detail: {
        presetId: input.kiosk.presetId,
        entries: input.kiosk.entries,
        cidrs: input.kiosk.network.cidrs.length,
      },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    setupConflict(error);
  }
  committed();
  // Find me needs keys for passes issued before this kiosk; the backfill is a harmless re-key if one ran.
  await enqueueKioskLookupBackfill(ctx, parent.org_id).catch(() =>
    ctx.log.error('kiosk.lookup.backfill_failed', {
      orgId: parent.org_id,
      code: 'KIOSK_BACKFILL_QUEUE',
    }),
  );
  const pairing = key ? made.pairing : await issuePairing(ctx, capture, plan.input, made.id);
  const row = await scanningDeviceRow(ctx.env.DB, parent.org_id, made.id);
  if (!row) throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  const view = await deviceView(
    ctx,
    row,
    projectedDeviceSettings(
      parent,
      row,
      scope,
      await deriveContextFor(ctx, parent.org_id, parent.mode, row),
    ),
  );
  return { ...(key ? { ...view, adminName: null } : view), pairing };
}

/** Name and `settings.kiosk` of a kiosk: the patch merges over what is stored, and the result must still hold. */
export async function updateKioskDevice(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  input: KioskUpdate,
  authority: TenantPassWrite,
) {
  const { device, session } = await kioskOf(ctx, sessionId, id);
  const { org_id: orgId, mode } = session;
  if (input.revision !== undefined && input.revision !== deviceConfigRevision(device))
    throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  if (device.mode !== mode) throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  const storedAll = JSON.parse(device.settings) as Record<string, unknown>;
  const current = KioskDeviceSettingsSchema.safeParse(storedAll.kiosk);
  if (!current.success)
    throw new ValidationError('Correct this Lobby’s settings first.', [], 'KIOSK_SETTINGS_INVALID');
  const next = KioskDeviceSettingsSchema.parse({ ...current.data, ...input.kiosk });
  const scope = await resolveSessionScope(ctx, session);
  validateKioskSettings(next, scope);
  await checkKioskReferences(
    ctx,
    orgId,
    mode,
    next,
    current.data.walkIn?.templateId,
    current.data.walkIn?.agreementIds,
  );
  await requireKioskGates(ctx, orgId, mode, next);
  const now = ctx.clock.now();
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.update',
    userId,
    authority,
    orgId,
    [
      scannerEpoch(id, device.scanner_epoch),
      sessionEpoch(session.id, session.config_epoch),
      exactlyOne('scanning_devices', { scanner_id: id, session_id: session.id }),
      ...(input.revision === undefined
        ? []
        : [rowIs('scanners', id, { name: device.name }, 'stale')]),
    ],
    CODES,
    id,
  );
  addScannerPatch(
    g,
    id,
    {
      ...(input.name === undefined ? {} : { name: input.name }),
      settings: JSON.stringify({ ...storedAll, kiosk: next }),
    },
    now,
  );
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(authority, userId),
      action: 'scan.kiosk.update',
      targetType: 'scanner',
      targetId: id,
      detail: { fields: Object.keys(input.kiosk), renamed: input.name !== undefined },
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
  await kickScreen(ctx, orgId, mode, id);
  const row = await scanningDeviceRow(ctx.env.DB, orgId, id);
  if (!row) throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  const view = await deviceView(
    ctx,
    row,
    projectedDeviceSettings(
      session,
      row,
      scope,
      await deriveContextFor(ctx, session.org_id, session.mode, row),
    ),
  );
  return authority.kind === 'api_key' ? { ...view, adminName: null } : view;
}
