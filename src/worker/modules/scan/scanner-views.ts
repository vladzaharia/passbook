import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import type { ScannerListQuerySchema } from '../../../shared/contracts/scanners.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { isCustomerScreen } from './customer-screen-settings.ts';
import { type Layer, orgLayer } from './customer-settings-layers.ts';
import { screenWithOrgDefaults } from './customer-settings-resolve.ts';
import { deriveContextFor } from './derive-input.ts';
import { dayStartMs, scannerDto } from './dto-console.ts';
import {
  type ConsoleScannerRow,
  countToday,
  getConsoleScanner,
  listConsoleScanners,
} from './repo-scanners.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { scanningSessionForDevice } from './repo-scanning-sessions.ts';
import { readScannerScope } from './repo-scope.ts';
import {
  conflictsWithAllScope,
  effectiveSessionSettings,
  resolveSessionScope,
} from './scanning-session-dto.ts';

async function withToday(ctx: ServiceContext, rows: ConsoleScannerRow[]) {
  const now = ctx.clock.now();
  const counts = await countToday(
    ctx.env.DB,
    rows
      .filter((r) => r.kind !== 'display')
      .map((r) => ({ id: r.id, since: dayStartMs(r.timeZone, now) })),
  );
  const orgDefaults = new Map<string, Promise<Layer | null>>();
  /** A customer screen runs on the org default wherever its own levels leave a field unset. */
  const withOrg = async <T extends { settings: ScannerSettings }>(
    row: ConsoleScannerRow,
    out: T,
    own: ScannerSettings | null,
  ): Promise<T> => {
    if (!isCustomerScreen(row.deviceRole, out.settings)) return out;
    const org =
      orgDefaults.get(row.orgId) ??
      orgLayer(ctx, row.orgId).catch((): null => {
        ctx.log.error('scan.customer_list_defaults_failed', {
          orgId: row.orgId,
          code: 'SCAN_CUSTOMER_LIST_DEFAULTS_FAILED',
        });
        return null;
      });
    orgDefaults.set(row.orgId, org);
    const layer = await org;
    if (layer === null) return out;
    return {
      ...out,
      settings: screenWithOrgDefaults(
        ctx,
        row.orgId,
        out.settings,
        own ? JSON.stringify(own) : row.settings,
        layer,
        row.deviceRole,
      ),
    };
  };
  return Promise.all(
    rows.map(async (row) => {
      const dto = scannerDto(row, now, counts.get(row.id) ?? 0);
      if (dto.settingsInvalid) {
        ctx.log.warn('scan.settings_invalid', {
          orgId: row.orgId,
          code: 'SCANNER_SETTINGS_INVALID',
        });
      }
      const [parent, device, scannerScope] = await Promise.all([
        scanningSessionForDevice(ctx.env.DB, row.orgId, row.id),
        scanningDeviceRow(ctx.env.DB, row.orgId, row.id),
        readScannerScope(ctx.env.DB, row, null),
      ]);
      if (parent) {
        const scope = await resolveSessionScope(ctx, parent);
        const settings =
          device && device.session_id === parent.id
            ? effectiveSessionSettings(
                parent,
                device,
                await deriveContextFor(ctx, parent.org_id, parent.mode, device),
              )
            : null;
        if (
          !settings ||
          parent.mode !== row.mode ||
          !scannerScope.valid ||
          (await conflictsWithAllScope(ctx, row, scope, settings))
        ) {
          return withOrg(
            row,
            { ...dto, accepts: null, settings: { ...dto.settings, acceptAllTemplates: false } },
            null,
          );
        }
        const { settingsInvalid: _stored, ...sessionDto } = dto;
        return withOrg(
          row,
          {
            ...sessionDto,
            accepts: scope.accepts,
            settings: scope.restricted ? { ...settings, acceptAllTemplates: false } : settings,
          },
          settings,
        );
      }
      return withOrg(
        row,
        {
          ...dto,
          accepts: !scannerScope.valid
            ? null
            : scannerScope.event
              ? { eventId: scannerScope.event.id }
              : scannerScope.templateIds.length
                ? { templateIds: scannerScope.templateIds }
                : null,
          settings: scannerScope.restricted
            ? { ...dto.settings, acceptAllTemplates: false }
            : dto.settings,
        },
        null,
      );
    }),
  );
}

export async function listScanners(
  ctx: ServiceContext,
  mode: Mode,
  query: z.infer<typeof ScannerListQuerySchema>,
  authority: TenantPassWrite,
) {
  if (
    (authority.kind === 'session'
      ? authority.capability !== 'scanning:read'
      : authority.scope !== 'scan-setup:read') ||
    authority.mode !== mode ||
    !query.orgId ||
    query.orgId !== authority.orgId
  )
    throw new ForbiddenError();
  const rows = await listConsoleScanners(ctx.env.DB, {
    ...query,
    orgId: authority.orgId,
    mode,
    limit: query.limit + 1,
  });
  const page = rows.slice(0, query.limit);
  return {
    items: await withToday(ctx, page),
    nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

/** A scanner by id, or 404. With `mode`, a scanner of the other mode is a 404 too. */
export async function loadScanner(
  ctx: ServiceContext,
  id: string,
  mode?: Mode,
): Promise<ConsoleScannerRow> {
  const row = await getConsoleScanner(ctx.env.DB, id, mode);
  if (!row) throw new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');
  return row;
}

export async function scannerView(ctx: ServiceContext, id: string) {
  const [dto] = await withToday(ctx, [await loadScanner(ctx, id)]);
  if (!dto) throw new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');
  return dto;
}
