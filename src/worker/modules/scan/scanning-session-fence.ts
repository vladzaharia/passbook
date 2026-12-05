import { ConflictError } from '../../platform/errors.ts';

/** Every write on a session goes through this: an archived session is read-only until it is restored. */
export function assertWritable(row: { archived_at: number | null }): void {
  if (row.archived_at !== null)
    throw new ConflictError(
      'This session is archived. Restore it first.',
      'SCANNING_SESSION_ARCHIVED',
    );
}
