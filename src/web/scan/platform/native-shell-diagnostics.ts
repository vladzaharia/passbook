import type { CrashReport } from '../../../shared/contracts/native-shell.ts';
import {
  type ScanAppDiagnostics,
  ScanAppDiagnosticsSchema,
} from '../../../shared/contracts/scan-app-diagnostics.ts';
import { ApiError } from '../../lib/errors.ts';
import { logNativeCode } from './native-shell-log.ts';

/**
 * Posts the shell's crash reports; they are acknowledged only once the server took them, so a 404
 * (route not deployed yet) or an outage leaves them with the shell for the next `ready`.
 */
export function createDiagnosticsForwarder(
  post: (body: ScanAppDiagnostics) => Promise<unknown>,
  ack: (ids: string[]) => void,
) {
  let inFlight = false;
  return async (reports: CrashReport[]): Promise<boolean> => {
    const parsed = ScanAppDiagnosticsSchema.safeParse({ reports });
    if (!parsed.success) {
      if (reports.length > 0) logNativeCode('scan.native_diagnostics_invalid');
      return false;
    }
    if (inFlight) return false;
    inFlight = true;
    try {
      await post(parsed.data);
    } catch (error) {
      logNativeCode(
        error instanceof ApiError && error.status === 404
          ? 'scan.native_diagnostics_unavailable'
          : 'scan.native_diagnostics_failed',
      );
      return false;
    } finally {
      inFlight = false;
    }
    ack(parsed.data.reports.map((r) => r.id));
    return true;
  };
}
