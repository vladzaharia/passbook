import type {
  ScreenGallery,
  ScreenKind,
  ScreenPresetList,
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

/**
 * One screen kind's settings reads (unified settings §2.2). The surface that owns the kind owns its
 * handler. A handler returns server-computed effective values only; the Console never merges.
 * The dispatcher validates every result against the C1 schemas before it leaves the Worker.
 */
export interface ScreenSettingsHandler {
  kind: ScreenKind;
  /**
   * The sheet at `query.level`. The dispatcher has proven every id belongs to `actor.orgId` and its mode,
   * and that a `deviceId` is live and its device role matches `kind`. Feature gates stay with the
   * handler: the kiosk handler (Lobby, L2) checks `scanning.selfCheckIn` itself.
   */
  view(
    ctx: ServiceContext,
    actor: ScreenSettingsActor,
    query: ScreenSettingsRead,
  ): Promise<SettingsView>;
  /** One gallery of the kind, every id once (ids only; names come from copy). */
  presets(gallery: ScreenGallery): ScreenPresetList;
}
