import { createLogger } from '../../platform/log.ts';

const log = createLogger({ module: 'scan-projection' });
const noted = new WeakSet<readonly string[]>();

/**
 * The callback for `leaksSecret`'s shape-only case: one log line per projection (keyed by its
 * spellings list) with the org id and surface, never the value.
 */
export function shapeDropNote(
  spellings: readonly string[],
  orgId: string,
  surface: string,
): () => void {
  return () => {
    if (noted.has(spellings)) return;
    noted.add(spellings);
    log.info('scan.projection_shape_dropped', {
      orgId,
      surface,
      code: 'SCAN_PROJECTION_SHAPE_DROPPED',
    });
  };
}
