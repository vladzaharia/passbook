import type { Mode } from '../../../shared/contracts/common.ts';
import { matches, retentionKeyEnv, sign } from './scan-retention-proof.ts';

/**
 * What a purge attests: the seals of these sequences left with the scans a retention receipt deleted, inside a
 * window of one mode whose scans were all created before `cutoff`.
 */
export interface PurgeBody {
  orgId: string;
  mode: Mode;
  cutoff: number;
  seqs: readonly number[];
  receiptId: string;
}

const purgeValue = (b: PurgeBody) => [
  b.orgId,
  b.mode,
  b.cutoff,
  [...b.seqs].sort((x, y) => x - y),
  b.receiptId,
];

export const signPurge = (env: object, b: PurgeBody): Promise<string> =>
  sign(retentionKeyEnv(env), 'scan-retention-purge.v1', purgeValue(b));

export const verifyPurge = (env: object, b: PurgeBody, mac: string): Promise<boolean> =>
  matches(retentionKeyEnv(env), 'scan-retention-purge.v1', purgeValue(b), mac);

/**
 * One audit run's snapshot: the sequence high-water mark, the live seals at or below it, the newest purge, the
 * checkpoints before this one, the proofs with no seal, the findings, and the seals already reported.
 */
export interface CheckpointBody {
  id: string;
  at: number;
  maxSeq: number;
  purgeN: number;
  sealed: number;
  prior: number;
  orphans: number;
  findings: number;
  flagged: readonly number[];
}

const checkpointValue = (b: CheckpointBody) => [
  b.id,
  b.at,
  b.maxSeq,
  b.purgeN,
  b.sealed,
  b.prior,
  b.orphans,
  b.findings,
  [...b.flagged],
];

export const signCheckpoint = (env: object, b: CheckpointBody): Promise<string> =>
  sign(retentionKeyEnv(env), 'scan-retention-checkpoint.v1', checkpointValue(b));

export const verifyCheckpoint = (env: object, b: CheckpointBody, mac: string): Promise<boolean> =>
  matches(retentionKeyEnv(env), 'scan-retention-checkpoint.v1', checkpointValue(b), mac);
