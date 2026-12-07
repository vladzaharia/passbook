import { type ScanDisplayDoc, ScanDisplayDocReadSchema } from './schema.ts';

/**
 * A stored `scan.display` as the renderers see it: unknown keys stripped, never refused, so an older
 * Worker still shows a document a newer one saved. A document that no longer fits is no document.
 */
export function readScanDisplay(raw: unknown): ScanDisplayDoc | undefined {
  if (raw === undefined || raw === null) return undefined;
  const parsed = ScanDisplayDocReadSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}
