import type { z } from 'zod';
import { type ScannerModeSchema, ScannerSettingsSchema } from '../../../shared/contracts/index.ts';
import { scanLine } from '../../../shared/copy/scan.ts';
import { SCAN_GO_LIVE_CUSTOM_SCREEN } from '../../../shared/copy/scan-setup.ts';
import { isKioskRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { ConflictError, FeatureNotIncludedError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { assertStandaloneSession } from './legacy-session.ts';
import { kickScreen } from './live.ts';
import { assertLiveFeatures, liveNeeds } from './live-features.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  scannerEpoch,
  sessionEpoch,
} from './repo-admin-grant.ts';
import { customScreenTemplate } from './repo-custom-screens.ts';
import { assertAdminConfigurationAuthority } from './repo-scanner-configuration-authority.ts';
import { addScannerPatchSessionSync } from './repo-scanner-configuration-sync.ts';
import { addScannerMode } from './repo-scanner-state.ts';
import { addDeviceModeSync, scanningDeviceRow } from './repo-scanning-devices.ts';
import { scanningSessionForDevice } from './repo-scanning-sessions.ts';
import {
  adminSetupId,
  setupMeta,
  watchedEvent,
  watchedScanners,
  watchedSessions,
  watchOf,
} from './repo-setups.ts';
import { nameTaken } from './scanner-name.ts';
import { loadScanner, scannerView } from './scanner-views.ts';
import { SCANNER_CODES } from './scanners.ts';

/** A kiosk keeps its walk-in and direction under `kiosk`, as `switchNeeds` reads them. */
function liveSettingsOf(row: { deviceRole: string; settings: string }): unknown {
  const settings: unknown = JSON.parse(row.settings);
  const kiosk =
    settings && typeof settings === 'object' && 'kiosk' in settings ? settings.kiosk : null;
  return isKioskRole(row.deviceRole) &&
    settings &&
    typeof settings === 'object' &&
    kiosk &&
    typeof kiosk === 'object'
    ? { ...settings, ...kiosk }
    : settings;
}

const tracksInOut = (raw: string | null | undefined): boolean => {
  try {
    const v: unknown = JSON.parse(raw ?? 'null');
    const c = v && typeof v === 'object' && 'checkIn' in v ? v.checkIn : null;
    return !!c && typeof c === 'object' && 'mode' in c && c.mode === 'in_out';
  } catch {
    return false;
  }
};

/** Go live / Move to Test mode. The token stays; the credential epoch moves with the mode. */
export async function changeMode(
  ctx: ServiceContext,
  userId: string,
  id: string,
  input: z.infer<typeof ScannerModeSchema>,
  authority: TenantPassWrite,
) {
  const db = ctx.env.DB;
  // A live key moves a scanner either way (console parity); a test key is refused by its grant.
  const row = await loadScanner(ctx, id, authority.kind === 'api_key' ? undefined : authority.mode);
  if (row.mode === input.mode) {
    await assertAdminConfigurationAuthority(
      db,
      row.orgId,
      {
        kind: 'admin',
        userId,
        authority,
        now: ctx.clock.now(),
      },
      { key: true },
    );
    return scannerView(ctx, id);
  }
  await assertStandaloneSession(ctx, row.orgId, id);
  const meta = await setupMeta(db, row.orgId, id);
  if (meta?.admin_user_id && (await adminSetupId(db, row.orgId, input.mode, meta.admin_user_id)))
    throw new ConflictError(
      'Use the existing admin setup in that mode.',
      'SCANNER_ADMIN_SETUP_EXISTS',
    );
  const watch = watchOf(meta);
  if (
    !isStaffDeviceRole(row.deviceRole) &&
    watch &&
    !watch.allOrg &&
    ((await watchedScanners(db, row.orgId, input.mode, watch.scannerIds)).length !==
      new Set(watch.scannerIds).size ||
      (await watchedSessions(db, row.orgId, input.mode, watch.sessionIds ?? [])).length !==
        new Set(watch.sessionIds ?? []).size ||
      (!!watch.eventId && !(await watchedEvent(db, row.orgId, input.mode, watch.eventId))))
  )
    throw new ValidationError(
      'Move the watched scanners, sessions and event to that mode first.',
      [],
      'SCANNER_WATCH_MODE',
    );
  const detach = row.eventId !== null;
  if (detach && !input.detachEvent)
    throw new ValidationError(
      'This event is in a different mode than the scanner.',
      [],
      'SCAN_MODE_MISMATCH',
    );
  const [device, parent] = await Promise.all([
    scanningDeviceRow(db, row.orgId, id),
    scanningSessionForDevice(db, row.orgId, id),
  ]);
  // Go live leaves the Test waiver: every waived feature the scanner uses must be on the Live plan.
  const customScreen = input.mode === 'live' ? await customScreenTemplate(db, row.orgId) : null;
  const liveChecks =
    input.mode === 'live'
      ? await assertLiveFeatures(ctx, row.orgId, [
          ...liveNeeds(row.deviceRole, liveSettingsOf(row), device?.surface),
          ...(customScreen !== null ? [{ key: 'scanning.displayCustom' }] : []),
        ]).catch((error: unknown) => {
          if (
            customScreen !== null &&
            error instanceof FeatureNotIncludedError &&
            error.feature === 'scanning.displayCustom'
          )
            throw new FeatureNotIncludedError(
              error.feature,
              scanLine(SCAN_GO_LIVE_CUSTOM_SCREEN, { name: customScreen }),
            );
          throw error;
        })
      : [];
  // A leaving kiosk records its exits only where the door tracks in/out.
  if (input.mode === 'live' && isKioskRole(row.deviceRole)) {
    const dir = (liveSettingsOf(row) as { direction?: unknown } | null)?.direction;
    if (
      (dir === 'out' || dir === 'both') &&
      !tracksInOut(row.settings) &&
      !tracksInOut(parent?.settings)
    )
      throw new ValidationError(
        'Turn on Track in / out for this Lobby before it goes live.',
        [],
        'KIOSK_DIRECTION_NEEDS_TRACKING',
      );
  }
  const now = ctx.clock.now();
  const g = adminGrant(
    ctx,
    'org.scan.scanner.mode',
    userId,
    authority,
    row.orgId,
    [
      scannerEpoch(id, row.configEpoch),
      exactlyOne('scanners', { id, mode: row.mode }, undefined, 'config'),
      ...(parent ? [sessionEpoch(parent.id, parent.config_epoch)] : []),
      ...liveChecks,
    ],
    SCANNER_CODES,
    id,
  );
  // Events belong to a mode: a check-in policy pinned to one cannot follow the scanner across.
  const parsed = ScannerSettingsSchema.safeParse(JSON.parse(row.settings));
  const cleared =
    parsed.success && parsed.data.checkIn?.eventId
      ? JSON.stringify({ ...parsed.data, checkIn: { ...parsed.data.checkIn, eventId: null } })
      : undefined;
  addScannerMode(g, id, input.mode, detach, now, cleared);
  if (device) {
    const { profileHistoryZoneId, ...sessionSettings } = JSON.parse(parent?.settings ?? '{}');
    addDeviceModeSync(g, id, input.mode);
    addScannerPatchSessionSync(
      g,
      id,
      {
        mode: input.mode,
        ...(detach ? { accepts: null } : {}),
        ...(cleared !== undefined
          ? { settings: cleared }
          : profileHistoryZoneId === undefined
            ? {}
            : { settings: JSON.stringify(sessionSettings) }),
      },
      now,
    );
  }
  g.add(
    audited(g, ctx, {
      orgId: row.orgId,
      ...adminActorOf(authority, userId),
      action: 'scanner.mode_change',
      targetType: 'scanner',
      targetId: id,
      detail: { from: row.mode, to: input.mode, detachedEvent: detach },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    nameTaken(error);
  }
  if (!isStaffDeviceRole(row.deviceRole)) await kickScreen(ctx, row.orgId, row.mode, id);
  return scannerView(ctx, id);
}
