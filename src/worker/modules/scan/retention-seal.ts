import type { Mode } from '../../../shared/contracts/common.ts';
import { matches, retentionKeyEnv, sign } from './scan-retention-proof.ts';

/** What a purge attests: the seals of these sequences left with the scans a retention receipt deleted. */
export interface PurgeBody {
  orgId: string;
  mode: Mode;
  seqs: readonly number[];
  receiptId: string;
}

const purgeValue = (b: PurgeBody) => [
  b.orgId,
  b.mode,
  [...b.seqs].sort((x, y) => x - y),
  b.receiptId,
];

export const signPurge = (env: object, b: PurgeBody): Promise<string> =>
  sign(retentionKeyEnv(env), 'scan-retention-purge.v1', purgeValue(b));

export const verifyPurge = (env: object, b: PurgeBody, mac: string): Promise<boolean> =>
  matches(retentionKeyEnv(env), 'scan-retention-purge.v1', purgeValue(b), mac);

/** One audit pass's totals: the newest seal, the live seals, the purged sequences and the latched proofs. */
export interface CheckpointBody {
  at: number;
  maxSeq: number;
  sealed: number;
  purged: number;
  latched: number;
}

const checkpointValue = (b: CheckpointBody) => [b.at, b.maxSeq, b.sealed, b.purged, b.latched];

export const signCheckpoint = (env: object, b: CheckpointBody): Promise<string> =>
  sign(retentionKeyEnv(env), 'scan-retention-checkpoint.v1', checkpointValue(b));

export const verifyCheckpoint = (env: object, b: CheckpointBody, mac: string): Promise<boolean> =>
  matches(retentionKeyEnv(env), 'scan-retention-checkpoint.v1', checkpointValue(b), mac);
