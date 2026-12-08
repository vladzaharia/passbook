import type { z } from 'zod';
import {
  type ScreenGallery,
  type ScreenKind,
  type ScreenPresetList,
  ScreenPresetListSchema,
  type ScreenPreview,
  type ScreenPreviewRequest,
  ScreenPreviewSchema,
  type ScreenSettingsQuery,
  type SettingsView,
  SettingsViewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
import { isCustomerRole, isKioskRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { type AuthContext, modeOf } from '../../platform/auth.ts';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { loadScanner } from './scanner-views.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { SCREEN_SETTINGS_HANDLERS } from './settings-view-handlers.ts';
import type {
  ScreenDevice,
  ScreenSettingsActor,
  ScreenSettingsHandler,
} from './settings-view-port.ts';
import { scannerAuthority, sessionAuthority } from './target-authority.ts';

/**
 * SCREEN_KIND_NOT_SERVED (409): the kind is valid but no handler serves it on this deploy yet.
 * It is a 409, not a 404, so a client tells "not built yet" apart from a level it cannot see.
 */
const handlerOf = (kind: ScreenKind): ScreenSettingsHandler => {
  const handler = SCREEN_SETTINGS_HANDLERS[kind];
  if (!handler || handler.kind !== kind)
    throw new ConflictError('These settings are not available yet.', 'SCREEN_KIND_NOT_SERVED');
  return handler;
};

type ReadMeta = { orgId?: string; kind: ScreenKind; read: 'view' | 'presets' | 'preview' };

/** SCREEN_VIEW_INVALID (500): a handler result the C1 schema refuses, logged with the first path. */
function refuse(ctx: ServiceContext, meta: ReadMeta, path: string): never {
  ctx.log.error('scan.settings_view_invalid', { ...meta, code: 'SCREEN_VIEW_INVALID', path });
  throw new AppError('SCREEN_VIEW_INVALID', 500, 'The settings could not be read. Try again.');
}

function checked<T extends z.ZodType>(
  ctx: ServiceContext,
  schema: T,
  value: unknown,
  meta: ReadMeta,
): z.output<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  return refuse(ctx, meta, parsed.error.issues[0]?.path.join('.') ?? '');
}

const sessionNotFound = () =>
  new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
const deviceNotFound = () => new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
const scannerNotFound = () => new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');

/** Scanner and operator are the staff kinds; customer and kiosk match their own role. */
const ROLE_OF_KIND: Record<ScreenKind, (role: unknown) => boolean> = {
  scanner: isStaffDeviceRole,
  operator: isStaffDeviceRole,
  customer: isCustomerRole,
  kiosk: isKioskRole,
};

/** The handler's own `serves` when it has one, else the kind's role. A `serves` that throws is false. */
function servesDevice(
  ctx: ServiceContext,
  orgId: string,
  kind: ScreenKind,
  device: ScreenDevice,
): boolean {
  const handler = SCREEN_SETTINGS_HANDLERS[kind];
  if (!handler?.serves) return ROLE_OF_KIND[kind](device.deviceRole);
  try {
    return handler.serves(device);
  } catch (error) {
    ctx.log.error('scan.settings_view_serves_failed', {
      orgId,
      kind,
      code: 'SCREEN_SERVES_FAILED',
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return false;
  }
}

/**
 * The org that owns the level, and the caller's `scanning:read` authority there. Same rules as the
 * console scan reads: a session or scanner of another org, or of the other mode, is not found;
 * an org the caller is not a member of is forbidden.
 */
async function readerOf(
  ctx: ServiceContext,
  auth: AuthContext,
  query: ScreenSettingsQuery,
): Promise<ScreenSettingsActor> {
  if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new UnauthenticatedError();
  const mode = modeOf(auth);
  if (query.sessionId !== undefined) {
    const session = await loadScanningSession(ctx, query.sessionId, mode);
    if (query.orgId !== undefined && query.orgId !== session.org_id) throw sessionNotFound();
    const actor = await sessionAuthority(ctx, auth, session.org_id, 'scanning:read');
    if (query.deviceId !== undefined) {
      const device = await scanningDeviceRow(ctx.env.DB, session.org_id, query.deviceId);
      if (
        !device ||
        device.session_id !== session.id ||
        device.mode !== mode ||
        device.revoked_at !== null ||
        !servesDevice(ctx, session.org_id, query.kind, {
          deviceRole: device.device_role,
          settings: device.settings,
        })
      )
        throw deviceNotFound();
    }
    return actor;
  }
  if (query.deviceId !== undefined) {
    const scanner = await loadScanner(ctx, query.deviceId, mode);
    const otherOrg = query.orgId !== undefined && query.orgId !== scanner.orgId;
    if (
      otherOrg ||
      scanner.revokedAt !== null ||
      !servesDevice(ctx, scanner.orgId, query.kind, {
        deviceRole: scanner.deviceRole,
        settings: scanner.settings,
      })
    )
      throw scannerNotFound();
    return scannerAuthority(ctx, auth, scanner.orgId, 'scanning:read');
  }
  const orgId = query.orgId ?? (auth.kind === 'api_key' ? auth.orgId : null);
  if (!orgId)
    throw new ValidationError('Name the organization.', [
      { path: 'orgId', message: 'Name the organization.' },
    ]);
  return tenantAuthorityOf(ctx, auth, orgId, 'scanning:read');
}

/** `GET /screen-settings`: checks the tenant, then asks the kind's handler for the sheet. */
export async function screenSettingsView(
  ctx: ServiceContext,
  auth: AuthContext,
  query: ScreenSettingsQuery,
): Promise<SettingsView> {
  const actor = await readerOf(ctx, auth, query);
  const handler = handlerOf(query.kind);
  const read = { ...query, orgId: actor.orgId };
  const meta: ReadMeta = { orgId: actor.orgId, kind: query.kind, read: 'view' };
  const view = checked(ctx, SettingsViewSchema, await handler.view(ctx, actor, read), meta);
  if (view.kind !== query.kind) refuse(ctx, meta, 'kind');
  if (view.level !== query.level) refuse(ctx, meta, 'level');
  return view;
}

/** `GET /screen-presets`: one gallery of the kind. Presets hold no org data. */
export function screenPresets(
  ctx: ServiceContext,
  kind: ScreenKind,
  gallery: ScreenGallery,
): ScreenPresetList {
  const meta: ReadMeta = { kind, read: 'presets' };
  const list = checked(ctx, ScreenPresetListSchema, handlerOf(kind).presets(gallery), meta);
  if (list.kind !== kind) refuse(ctx, meta, 'kind');
  if (list.gallery !== gallery) refuse(ctx, meta, 'gallery');
  return list;
}

/** `POST /screen-preview`: the draft over the sample at the level; nothing is read live or written. */
export async function screenPreview(
  ctx: ServiceContext,
  auth: AuthContext,
  request: ScreenPreviewRequest,
): Promise<ScreenPreview> {
  const query: ScreenSettingsQuery = {
    kind: request.kind,
    orgId: request.scope.orgId,
    ...request.at,
  };
  const actor = await readerOf(ctx, auth, query);
  const handler = handlerOf(request.kind);
  if (!handler.preview)
    throw new ConflictError('This preview is not available yet.', 'SCREEN_KIND_NOT_SERVED');
  const read = { ...query, orgId: actor.orgId };
  const meta: ReadMeta = { orgId: actor.orgId, kind: request.kind, read: 'preview' };
  const view = checked(ctx, SettingsViewSchema, await handler.view(ctx, actor, read), meta);
  const preview = checked(ctx, ScreenPreviewSchema, handler.preview(request, view), meta);
  if (preview.kind !== request.kind) refuse(ctx, meta, 'kind');
  return preview;
}
