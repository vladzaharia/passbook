import { run, type SqlValue } from '../../src/worker/platform/db.ts';
import { withoutTrigger } from './triggers.ts';

const GUARDS = [
  'passes_scan_code_is_digest_update',
  'pass_scan_code_legacy_move',
  'pass_credential_transfer_required',
  'pass_credential_transfer_pending_pass_guard',
];

/** Runs `sql` with the triggers that keep `passes.scan_code` a digest dropped, to stage a row as an older writer left it. */
export async function stageLegacyScanCode(
  db: D1Database,
  sql: string,
  params: readonly SqlValue[] = [],
): Promise<void> {
  const step = (i: number): Promise<unknown> =>
    i === GUARDS.length
      ? run(db, sql, params)
      : withoutTrigger(db, GUARDS[i] as string, () => step(i + 1));
  await step(0);
}
