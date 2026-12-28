import { first } from '../../platform/db.ts';
import type { ScanActor } from './actor.ts';

export function hasCardReview(db: D1Database, actor: ScanActor, id: string) {
  return first(db, 'SELECT 1 FROM profile_card_views WHERE org_id=? AND mode=? AND id=?', [
    actor.orgId,
    actor.mode,
    id,
  ]);
}
