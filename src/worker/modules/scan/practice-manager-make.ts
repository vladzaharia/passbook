import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { PracticeActor } from './practice-kit.ts';
import { adminActorOf, adminGrant, audited } from './repo-admin-grant.ts';
import { practiceManagerRow, staffNameTaken } from './repo-practice-sam.ts';
import { hashPin } from './staff-pin-hash.ts';

/**
 * Makes the org's Sam Practice row when a console kit sync runs, under that sync's own scanning:manage
 * authority (the grant that makes any staff row). The PIN hash is of a random token thrown away and there
 * is no pin_tag, so no PIN signs Sam in; `practice=1` keeps it out of Live lists and counts. A no-op when
 * the org has one. A taken name (a real person holds "Sam Practice") makes it "Sam Practice (practice)".
 */
export async function ensurePracticeManagerRow(
  ctx: ServiceContext,
  actor: PracticeActor,
  orgId: string,
): Promise<void> {
  const db = ctx.env.DB;
  if (await practiceManagerRow(db, orgId)) return;
  const sam = PERSONAS.sam.name ?? 'Sam Practice';
  const name = (await staffNameTaken(db, orgId, sam)) ? `${sam} (practice)` : sam;
  const id = ctx.ids.id();
  const pinHash = await hashPin(ctx.env, id, ctx.ids.token());
  const now = ctx.clock.now();
  const g = adminGrant(
    ctx,
    'org.scan.staff.create',
    actor.userId,
    actor.setupAuthority,
    orgId,
    [],
    undefined,
    id,
  );
  g.insertSelect(
    'scan_staff',
    [
      'id',
      'name',
      'role',
      'pin_hash',
      'pin_mac_version',
      'pin_set_at',
      'practice',
      'created_at',
      'updated_at',
    ],
    [id, name, 'manager', pinHash, macKeyVersion(ctx.env), now, 1, now, now],
  );
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(actor.setupAuthority, actor.userId),
      action: 'scan_staff.create',
      targetType: 'scan_staff',
      targetId: id,
      detail: { role: 'manager', practice: true },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    // A concurrent sync made it first (one row per org), or a person took the name meanwhile.
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    ctx.log.info('scan.practice_manager_raced', { orgId, code: 'unique' });
    return;
  }
  ctx.log.info('scan.practice_manager_made', { orgId });
}
