import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deriveContextFor } from './derive-input.ts';
import { deviceTypeFields } from './device-type-fields.ts';
import { parseSettings } from './dto-console.ts';
import { getConsoleScanner } from './repo-scanners.ts';
import type { ScanningDeviceRow } from './repo-scanning-devices.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';
import { readScannerScope } from './repo-scope.ts';
import {
  conflictsWithAllScope,
  deviceDto,
  effectiveSessionSettings,
  type ResolvedSessionScope,
} from './scanning-session-dto.ts';

/** The device as the admin and the workspace read it, with its type fields under today's plan. */
export async function deviceView(
  ctx: ServiceContext,
  row: ScanningDeviceRow,
  settings?: ScannerSettings,
  typeStatus?: Parameters<typeof deviceTypeFields>[2],
) {
  return deviceDto(row, ctx.clock.now(), settings, await deviceTypeFields(ctx, row, typeStatus));
}

/** The session's devices as the console shows them, each with its scope as it holds now. */
export function sessionDeviceViews(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  session: { settings: { acceptAllTemplates?: boolean } },
  scope: ResolvedSessionScope,
  devices: readonly ScanningDeviceRow[],
) {
  return Promise.all(
    devices.map(async (d) => {
      const settings = effectiveSessionSettings(
        row,
        d,
        await deriveContextFor(ctx, row.org_id, row.mode, d),
      );
      const scanner = await getConsoleScanner(ctx.env.DB, d.scanner_id);
      const invalidScannerScope =
        !scanner ||
        scanner.mode !== row.mode ||
        !(await readScannerScope(ctx.env.DB, scanner, null)).valid;
      const conflict =
        !!scanner && !!settings && (await conflictsWithAllScope(ctx, scanner, scope, settings));
      return deviceView(
        ctx,
        d,
        settings
          ? {
              ...settings,
              acceptAllTemplates:
                !invalidScannerScope && !conflict && session.settings.acceptAllTemplates === true,
            }
          : { ...parseSettings(d.settings), acceptAllTemplates: false, lookup: false },
      );
    }),
  );
}
