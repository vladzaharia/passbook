import { first } from '../../platform/db.ts';

/** The latest pairing or forget row for a scanner names the reader last paired, or none. */
const LAST_PAIRED = `(SELECT json_extract(detail, '$.label') FROM audit_log
  WHERE target_type = 'scanner' AND target_id = ?
    AND action IN ('scanner.reader_paired', 'scanner.reader_forgotten')
  ORDER BY at DESC, id DESC LIMIT 1)`;

/** SQL true while `label` is a different reader than the one last paired: audit then, and only then. */
export const readerChangedSql = (scannerId: string, label: string) => ({
  sql: `${LAST_PAIRED} IS NOT ?`,
  params: [scannerId, label],
});

export async function readerChanged(
  db: D1Database,
  scannerId: string,
  label: string,
): Promise<boolean> {
  const { sql, params } = readerChangedSql(scannerId, label);
  const row = await first<{ changed: number }>(db, `SELECT (${sql}) AS changed`, params);
  return row?.changed === 1;
}
