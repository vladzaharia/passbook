import type { Grant } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { rotateRollingSeed } from './repo-rolling.ts';
import type { RollingSeedPlan } from './rolling-keys.ts';

/** The mark a new scan code writes: the keyed hash of the code rotated out, and who rotated it. */
export interface ScanCodeRotation {
  oldCodeHash: string;
  /** The roster hash (32 hex) of the same code, for the offline delta; absent when unknown. */
  oldRosterHash?: string | undefined;
  rotatedAt: number;
  actorType: string;
  actorId: string | null;
  /** The new seed of a rolling pass; it rotates in the same batch as the scan code. */
  rolling?: RollingSeedPlan | undefined;
}

/**
 * Adds the mark before the pass update (its trigger looks for it). It lands only while the pass is
 * still at `expectedVersion`, so a lost compare-and-swap leaves no mark behind.
 */
export function addRotationMark(
  g: Grant,
  requestId: string | null,
  passId: string,
  expectedVersion: number,
  r: ScanCodeRotation,
): void {
  g.insertSelect(
    'scan_code_rotations',
    [
      'pass_id',
      'old_code_hash',
      'new_version',
      'rotated_at',
      'actor_type',
      'actor_id',
      'old_roster_hash',
    ],
    [
      passId,
      r.oldCodeHash,
      expectedVersion + 1,
      r.rotatedAt,
      r.actorType,
      r.actorId,
      r.oldRosterHash ?? null,
    ],
    { when: [exists('passes', { id: passId, version: expectedVersion })] },
  );
  if (r.rolling) rotateRollingSeed(g, r.rolling, { expectedVersion, now: r.rotatedAt });
  // The audit row commits with the mark and only if it landed; it never carries a code.
  g.audit(
    {
      at: r.rotatedAt,
      orgId: null,
      actorType: r.actorType,
      actorId: r.actorId,
      action: 'pass.new_code',
      targetType: 'pass',
      targetId: passId,
      requestId,
      ipPrefix: null,
      detail: null,
    },
    [exists('scan_code_rotations', { pass_id: passId, new_version: expectedVersion + 1 })],
  );
}
