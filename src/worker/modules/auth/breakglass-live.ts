import { envString } from '../../platform/env.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';

const KEY = 'auth.breakglass_epoch';
const HASH = /^[0-9a-f]{64}$/;

/** Which token is current, and since when. `fp` is null while the feature is off. */
interface Epoch {
  fp: string | null;
  since: number;
}

/** The current token as a fingerprint that is not the token's hash; null when the feature is off. */
export async function breakglassFingerprint(env: object): Promise<string | null> {
  const hash = (envString(env, 'BREAKGLASS_TOKEN_SHA256') ?? '').trim().toLowerCase();
  return HASH.test(hash) ? sha256Hex(`breakglass-epoch:${hash}`) : null;
}

async function readEpoch(db: D1Database): Promise<Epoch | null> {
  return (await readSystemValue(db, KEY)) as Epoch | null;
}

/** A sign-in with the current token: a new or rotated token starts a new epoch, which ends every earlier session. */
export async function startBreakglassEpoch(
  env: { DB: D1Database },
  fp: string,
  now: number,
): Promise<void> {
  const stored = await readEpoch(env.DB);
  if (stored?.fp !== fp) await writeSystemValue(env.DB, KEY, { fp, since: now }, now);
}

/**
 * A break-glass session lives only while the feature is on and its token is the one it was made under.
 * Turning the feature off or rotating the token ends the sessions at their next request; no session row
 * is touched, and a session from before this check existed is ended once.
 */
export async function breakglassSessionLive(
  env: { DB: D1Database },
  createdAt: number,
  now: number,
): Promise<boolean> {
  const fp = await breakglassFingerprint(env);
  const stored = await readEpoch(env.DB);
  if (fp === null) {
    if (stored?.fp !== null) await writeSystemValue(env.DB, KEY, { fp: null, since: now }, now);
    return false;
  }
  return stored?.fp === fp && createdAt >= stored.since;
}
