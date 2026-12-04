import { entitlementRowsStmt } from '../../platform/repo-entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { platformSettingsStmt } from '../settings/service.ts';
import type { ActRequestInput } from './act-claim.ts';
import type { CredentialTombstoneSnapshot } from './credential-input.ts';
import type { ScanActor } from './guard.ts';
import { replayScanByKeyStmt } from './repo-act-authority.ts';
import { credentialTombstonesClearStmt } from './repo-credential-tombstones.ts';
import { scanAuthorizedStmt, scanReadAuthority } from './repo-read-authority.ts';
import type { TagAct } from './tag-scan.ts';

/** The first batch of a scan that does not take the fast path: replay, settings, grant, tombstones, entitlements, tag reads. */
export function readInitial(
  ctx: ServiceContext,
  actor: ScanActor,
  request: ActRequestInput,
  captured: CredentialTombstoneSnapshot,
  tag: TagAct | undefined,
): Promise<D1Result<{ authorized?: unknown }>[]> {
  const authority = scanReadAuthority(actor, { now: ctx.clock.now() });
  return ctx.env.DB.batch<{ authorized?: unknown }>([
    replayScanByKeyStmt(ctx.env.DB, actor.actorKey, request.idempotencyKey),
    platformSettingsStmt(ctx.env.DB),
    scanAuthorizedStmt(ctx.env.DB, authority),
    credentialTombstonesClearStmt(
      ctx.env.DB,
      actor.orgId,
      actor.mode,
      captured.credentialTombstoneRefs,
      captured.credentialKeysetCommitment,
    ),
    entitlementRowsStmt(ctx.env.DB, actor.orgId),
    ...(tag?.stmts ?? []),
  ]);
}
