import { failure, type Req } from './asc-http.ts';
import { certificate, ID, many, type Resource } from './asc-resources.ts';
import {
  type Allowed,
  hasSettledReplacement,
  isFrozen,
  releaseRevokeSlot,
  takeRevokeSlot,
} from './ledger.ts';
import { assertRevokeReason, OWNER_REVOKE, refuse } from './policy.ts';
import { AscError } from './types.ts';

export interface RevokeDeps {
  db: D1Database;
  now: () => number;
  guard: <T>(
    method: string,
    target: string | null,
    runId: string | undefined,
    check: () => Promise<T>,
  ) => Promise<T>;
  ledgered: <T>(
    method: string,
    target: string | null,
    runId: string | undefined,
    fn: (req: Req) => Promise<T>,
    expired?: boolean,
  ) => Promise<T>;
  certificateOwner: (
    req: Req,
    certAscId: string,
  ) => Promise<Allowed & { ascId: string; cert: Resource }>;
}

/** Stable code: the owner must clear `asc_freeze` before any revoke. */
function frozen(): never {
  throw new AscError('ASC_FROZEN', 'Revoking is frozen; the owner must clear it.');
}

/** Revokes a superseded certificate: never the newest, never a platform one, only with a settled replacement. */
export async function revokeCertificate(
  { db, now, guard, ledgered, certificateOwner }: RevokeDeps,
  certAscId: string,
  reason: string,
  runId?: string,
): Promise<void> {
  await guard('revokeCertificate', certAscId, runId, async () => {
    assertRevokeReason(reason);
    if (!ID.test(certAscId)) refuse('Invalid certificate id.');
    if (await isFrozen(db)) frozen();
  });
  // The owner lookup is its own ledgered call, so a refused lookup never uses the hourly revoke slot.
  const owner = await ledgered('revokeCertificate.read', certAscId, runId, async (req) => {
    const found = await certificateOwner(req, certAscId);
    if (OWNER_REVOKE.has(found.identifier))
      refuse('Platform pass type certificates are revoked by the owner only.');
    // Installed passes depend on the newest certificate: only a superseded one may go.
    const mine = certificate(found.cert);
    const all = many(
      await req('GET', `/v1/passTypeIds/${encodeURIComponent(found.ascId)}/certificates?limit=200`),
    ).map(certificate);
    const newer = all.some(
      (c) => c.ascId !== mine.ascId && (c.expiresAt ?? 0) > (mine.expiresAt ?? 0),
    );
    if (!newer) refuse('Refusing to revoke the newest certificate of a pass type.');
    if (!(await hasSettledReplacement(db, found.ascId, certAscId, now(), mine.expiresAt)))
      refuse('A replacement must be active and 7 days old before a revoke.');
    return { ascId: found.ascId, expired: mine.expiresAt !== null && mine.expiresAt <= now() };
  });
  await ledgered(
    'revokeCertificate',
    certAscId,
    runId,
    async (req) => {
      if (!(await takeRevokeSlot(db, certAscId, owner.ascId, now(), owner.expired))) {
        if (await isFrozen(db)) frozen();
        refuse('This pass type already had a revoke in the last 7 days.');
      }
      const res = await req('DELETE', `/v1/certificates/${certAscId}`);
      if (res.status === 204 || res.status === 200 || res.status === 404) return; // 404: already revoked
      // A definite 4xx revoked nothing: give the slot back so a retry is not refused. 5xx keeps it.
      if (res.status >= 400 && res.status < 500) await releaseRevokeSlot(db, certAscId, now());
      throw failure(res);
    },
    owner.expired,
  );
}
