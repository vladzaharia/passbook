import { first } from '../../platform/db.ts';

/** Has this operation already written the audit row for a Set up step? A retry records a missed one once. */
export async function setupStepAudited(
  db: D1Database,
  action: string,
  operationId: string,
): Promise<boolean> {
  const row = await first(
    db,
    "SELECT 1 FROM audit_log WHERE action = ? AND json_extract(detail, '$.operationId') = ?",
    [action, operationId],
  );
  return row !== null && row !== undefined;
}
