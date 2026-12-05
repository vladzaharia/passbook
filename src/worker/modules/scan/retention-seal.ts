import type { Mode } from '../../../shared/contracts/common.ts';
import type { CheckpointRow } from './repo-retention-audit.ts';
import { matches, retentionKeyEnv, sign } from './scan-retention-proof.ts';

/**
 * What a purge attests: the seals of these sequences left with the scans a retention receipt deleted, inside a
 * window of one mode whose scans were all created before `cutoff`. `n` is assigned at insert and can't be
 * signed: the purged rows carry it, and the audit requires the rows under each `n` to be exactly `seqs`.
 */
export interface PurgeBody {
  id: string;
  orgId: string;
  mode: Mode;
  cutoff: number;
  seqs: readonly number[];
  receiptId: string;
}

const purgeValue = (b: PurgeBody) => [
  b.id,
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
 * A seal's keyed hash: the audit sums them, so a seal rewritten, moved to another sequence, org or mode changes
 * the sum.
 */
export const sealHash = (
  env: object,
  s: { seq: number; scanId: string; proofMac: string; orgId: string; mode: string },
): Promise<string> =>
  sign(retentionKeyEnv(env), 'scan-retention-seal.v2', [
    s.seq,
    s.scanId,
    s.proofMac,
    s.orgId,
    s.mode,
  ]);

/** A hidden scan's keyed fingerprint, 128 bits: changing the row without the key changes it. */
export const hiddenMark = async (env: object, value: unknown): Promise<string> =>
  (await sign(retentionKeyEnv(env), 'scan-retention-hidden.v1', value)).slice(0, 32);

/** An invalid head key's keyed mark, so each such key is mailed once and a writer cannot mark one ahead of time. */
export const invalidHeadMark = async (env: object, key: string): Promise<string> =>
  (await sign(retentionKeyEnv(env), 'scan-retention-anchor-invalid.v1', key)).slice(0, 32);

export const ZERO_DIGEST = '0'.repeat(64);
const MOD = 1n << 256n;

/** `a + b` (or `a - b`) modulo 2^256 over hex: a sum of seal hashes that does not depend on order. */
export function addDigest(a: string, b: string, minus = false): string {
  const v = BigInt(`0x${a}`) + (minus ? -1n : 1n) * BigInt(`0x${b}`);
  return (((v % MOD) + MOD) % MOD).toString(16).padStart(64, '0');
}

/**
 * One audit run's snapshot: the sequence high-water mark, the live seals at or below it, the newest purge, the
 * checkpoints before this one, the proofs with no seal, the findings, and the findings already reported.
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
  /** The sum of the hashes of the live seals at or below `maxSeq` once purges up to `purgeN` took theirs. */
  digest: string;
  flagged: readonly string[];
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
  b.digest,
  [...b.flagged],
];

export const signCheckpoint = (env: object, b: CheckpointBody): Promise<string> =>
  sign(retentionKeyEnv(env), 'scan-retention-checkpoint.v1', checkpointValue(b));

export const verifyCheckpoint = (env: object, b: CheckpointBody, mac: string): Promise<boolean> =>
  matches(retentionKeyEnv(env), 'scan-retention-checkpoint.v1', checkpointValue(b), mac);

/** A JSON array whose every item passes `ok`, else null. */
export const jsonList = <T>(text: string, ok: (v: unknown) => v is T): T[] | null => {
  try {
    const v: unknown = JSON.parse(text);
    return Array.isArray(v) && v.every(ok) ? v : null;
  } catch {
    return null;
  }
};

const isKey = (v: unknown): v is string => typeof v === 'string';

/** The keys a checkpoint row flags when its signature holds, else null. */
export async function checkpointFlags(env: object, c: CheckpointRow): Promise<Set<string> | null> {
  const flagged = jsonList(c.flagged, isKey);
  if (!flagged) return null;
  const body = {
    id: c.id,
    at: c.at,
    maxSeq: c.max_seq,
    purgeN: c.purge_n,
    sealed: c.sealed,
    prior: c.prior,
    orphans: c.orphans,
    findings: c.findings,
    digest: c.digest,
    flagged,
  };
  return (await verifyCheckpoint(env, body, c.mac)) ? new Set(flagged) : null;
}
