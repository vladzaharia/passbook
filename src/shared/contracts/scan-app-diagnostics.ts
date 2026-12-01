import { z } from 'zod';
import { CrashReportSchema, MAX_CRASH_REPORTS } from './native-shell.ts';

/** `POST /scan/device/diagnostics`: the page forwards the shell's `crashReports` event. Codes only. */
export const ScanAppDiagnosticsSchema = z.strictObject({
  reports: z.array(CrashReportSchema).min(1).max(MAX_CRASH_REPORTS),
});
export type ScanAppDiagnostics = z.infer<typeof ScanAppDiagnosticsSchema>;
