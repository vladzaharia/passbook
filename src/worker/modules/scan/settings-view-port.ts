import type {
  ScreenGallery,
  ScreenKind,
  ScreenPresetList,
  ScreenPreview,
  ScreenPreviewRequest,
  ScreenSettingsQuery,
  SettingsView,
} from '../../../shared/contracts/scan-settings-view.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';

/**
 * Who reads a sheet: the authority the dispatcher captured for the org that owns the level
 * (`scanning:read`), as the console scan routes capture it. Its `orgId` and `mode` are the tenant.
 */
export type ScreenSettingsActor = TenantPassWrite;

/** The query a handler receives: the org is always named, already checked against the actor. */
export type ScreenSettingsRead = ScreenSettingsQuery & { orgId: string };

/** The device a query names, as the dispatcher proves it live: its role and its stored settings JSON. */
export interface ScreenDevice {
  deviceRole: string;
  settings: string;
}

/**
 * One screen kind's settings reads (unified settings §2.2). The surface that owns the kind owns its
 * handler. A handler returns server-computed effective values only; the Console never merges.
 * The dispatcher validates every result against the C1 schemas before it leaves the Worker.
 */
export interface ScreenSettingsHandler {
  kind: ScreenKind;
  /**
   * The sheet at `query.level`. The dispatcher has proven every id belongs to `actor.orgId` and its mode,
   * and that a `deviceId` is live and serves `kind` (see `serves`). Feature gates stay with the
   * handler: the kiosk handler (Lobby, L2) checks `scanning.selfCheckIn` itself.
   */
  view(
    ctx: ServiceContext,
    actor: ScreenSettingsActor,
    query: ScreenSettingsRead,
  ): Promise<SettingsView>;
  /**
   * Whether this device is a screen of the kind. Optional: when absent the dispatcher requires the device role
   * to be the kind's own (staff roles for scanner and operator, customer, kiosk). A kind that a device can be
   * by arrangement alone, such as a Duo's outside region, implements it. `false` is a 404.
   * It replaces the role check, so it must accept the kind's own role too. It must be pure and cheap; one that throws
   * counts as `false` and is logged as `scan.settings_view_serves_failed`.
   */
  serves?(device: ScreenDevice): boolean;
  /**
   * The preview of the kind: pure, over the fixed `SCREEN_SAMPLE` and the sheet the dispatcher read at the
   * request's level (`view`). It never reads a live template, holder or pass. Absent: not served (409).
   */
  preview?(request: ScreenPreviewRequest, view: SettingsView): ScreenPreview;
  /** One gallery of the kind, every id once (ids only; names come from copy). */
  presets(gallery: ScreenGallery): ScreenPresetList;
}
