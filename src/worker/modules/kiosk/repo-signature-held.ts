import { first } from '../../platform/db.ts';

/** Whether the acceptance already holds key data, so a second signature would orphan the first object. */
export async function holdsSignature(db: D1Database, acceptanceId: string): Promise<boolean> {
  return (
    (await first(
      db,
      'SELECT 1 AS x FROM scan_agreement_acceptances WHERE id = ? AND kek_version IS NOT NULL',
      [acceptanceId],
    )) !== null
  );
}
