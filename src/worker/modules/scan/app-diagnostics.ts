import type { z } from 'zod';
import type { ScanAppDiagnosticsSchema } from '../../../shared/contracts/scan-app-diagnostics.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import { writeEvent } from '../../platform/analytics.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';

const osMajor = (os: string): string => /\d+/.exec(os)?.[0] ?? 'unknown';

/**
 * Records a shell's crash reports: one log line and one Analytics Engine point each. Only codes
 * leave the request: platform, app version, OS major, kind and a hash of the detail. The detail
 * itself, the report id and the device never reach a log line.
 */
export async function recordAppDiagnostics(
  ctx: ServiceContext,
  actor: ScanActor,
  input: z.infer<typeof ScanAppDiagnosticsSchema>,
): Promise<{ ids: string[] }> {
  if (actor.principal !== 'scanner' || !actor.scanner)
    throw new ForbiddenError('Only a paired device reports crashes.');
  const row = await scanningDeviceRow(ctx.env.DB, actor.orgId, actor.scanner.id);
  const platform = readStoredCapabilities(row?.capabilities ?? null)?.native?.platform ?? 'unknown';
  for (const report of input.reports) {
    const signature = (await sha256Hex(report.detail)).slice(0, 16);
    ctx.log.info('scan.app_crash', {
      code: 'SCAN_APP_CRASH',
      orgId: actor.orgId,
      platform,
      appVersion: report.appVersion,
      osMajor: osMajor(report.os),
      kind: report.kind,
      signature,
    });
    writeEvent(
      ctx.env,
      { event: 'scan.app_crash', orgId: actor.orgId, outcome: report.kind, mode: actor.mode },
      ctx.log,
    );
  }
  return { ids: input.reports.map((r) => r.id) };
}
