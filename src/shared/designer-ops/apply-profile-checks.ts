import { type PassCheck, PassChecksSchema } from '@/shared/contracts/profile-sharing.ts';
import { copy } from '@/shared/designer-ops/apply-pass.ts';
import { type DesignDoc, type Dict, isRecord } from '@/shared/designer-ops/doc.ts';
import { DEFAULT_SCAN_ACTION } from '@/shared/scan-defaults.ts';

export function profileChecks(manifest: Dict): PassCheck[] | null {
  const scan = isRecord(manifest.scan) ? manifest.scan : {};
  const result = PassChecksSchema.safeParse(
    scan.profileChecks === undefined ? [] : scan.profileChecks,
  );
  return result.success ? result.data : null;
}

export function setProfileChecks(doc: DesignDoc, checks: PassCheck[]): DesignDoc {
  const result = PassChecksSchema.safeParse(checks);
  if (!result.success) return doc;
  const next = copy(doc);
  const scan = isRecord(next.manifest.scan) ? next.manifest.scan : {};
  if (result.data.length) {
    next.manifest.scan = { actions: [DEFAULT_SCAN_ACTION], ...scan, profileChecks: result.data };
  } else if (scan.profileChecks !== undefined) {
    delete scan.profileChecks;
    next.manifest.scan = scan;
  }
  return next;
}
