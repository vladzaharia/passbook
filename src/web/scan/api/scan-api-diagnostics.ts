import type { ScanAppDiagnostics } from '../../../shared/contracts/scan-app-diagnostics.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

/** The native shell's crash reports, forwarded by the page. */
export function diagnosticsCalls(request: ScanRequest) {
  return {
    appDiagnostics: (body: ScanAppDiagnostics, call?: Call) =>
      request('POST', '/device/diagnostics', null, body, call),
  };
}
