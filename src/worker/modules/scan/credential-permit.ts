import { SUBJECT_TTL_MS } from '../../../shared/contracts/credential-roster.ts';
import type { TagEvidence } from '../../../shared/contracts/scan-batch-item.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { safeEqual } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { credentialEpochOfActor } from './scan-epochs.ts';

/** The ordinary code-list MAC lasts 24h. A compact receipt must also prove which shorter
 * grant the paired reader had. Only an approved no-list catalog can omit the record digest. */
export function recordPermit(
  ctx: ServiceContext,
  actor: ScanActor,
  scopeKey: string,
  policyDigest: string,
  issuedAt: number,
  until: number,
  recordId: string | null,
) {
  return keyedDigest(
    ctx.env,
    'scan.compact.permit.v1',
    JSON.stringify([
      actor.orgId,
      actor.mode,
      actor.actorKey,
      scopeKey,
      credentialEpochOfActor(actor),
      policyDigest,
      issuedAt,
      until,
      recordId,
    ]),
  );
}

export async function permitCovers(
  ctx: ServiceContext,
  actor: ScanActor,
  scopeKey: string,
  issuedAt: number,
  evidence: TagEvidence,
) {
  const { grant, clientTs, policyDigest, rosterless, recordId } = evidence;
  if (
    !grant ||
    !recordId ||
    clientTs < issuedAt ||
    clientTs >= grant.until ||
    grant.until - issuedAt > SUBJECT_TTL_MS
  )
    return false;
  const expected = await recordPermit(
    ctx,
    actor,
    scopeKey,
    policyDigest,
    issuedAt,
    grant.until,
    rosterless ? null : recordId,
  );
  return safeEqual(expected, grant.permit);
}
