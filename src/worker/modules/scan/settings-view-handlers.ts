import type { ScreenKind } from '../../../shared/contracts/scan-settings-view.ts';
import { customerSettingsHandler } from './customer-settings-view.ts';
import type { ScreenSettingsHandler } from './settings-view-port.ts';
import { operatorSettingsHandler, scannerSettingsHandler } from './settings-view-staff.ts';

/**
 * The handler of each screen kind, owned by its surface: scanner and operator (n8-sv, V1b),
 * customer (Marquee, M2), kiosk (Lobby, L2). A kind not listed is refused with
 * SCREEN_KIND_NOT_SERVED. Add one line per handler.
 */
export const SCREEN_SETTINGS_HANDLERS: Readonly<
  Partial<Record<ScreenKind, ScreenSettingsHandler>>
> = {
  scanner: scannerSettingsHandler,
  operator: operatorSettingsHandler,
  customer: customerSettingsHandler,
};
