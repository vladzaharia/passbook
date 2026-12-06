import type { PassJson } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from '../passes/builder.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import type { Pass } from '../passes/repo.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { getPassLifecycle } from '../passes/repo-remove.ts';
import type { StoredPassJson } from '../passes/scan-code-at-rest.ts';
import { guestInputOf, openStored } from '../passes/stored-pass-json.ts';
import { timedOrBuilt } from '../passes/timed-source.ts';
import { canPresent } from '../public/presentation.ts';
import { passJsonAtVersion } from '../public/repo.ts';
import { readWalletPassSnapshot } from './instance.ts';

export interface OfferPassSnapshot {
  pass: Pass;
  lifecycleGeneration: number;
  credentialGeneration: number;
  rawPassJson: string;
  passJson: Record<string, unknown>;
}

/** Keep the complete KEK binding set fixed across asynchronous offer operations. */
export function captureOfferContext(ctx: ServiceContext): ServiceContext {
  return { ...ctx, env: Object.freeze({ ...ctx.env }) };
}

/** Missing, invalid, stale, or inactive materialization is never projected. */
export async function offerPassSnapshot(
  ctx: ServiceContext,
  passOrId: Pass | string,
): Promise<OfferPassSnapshot | null> {
  ctx = captureOfferContext(ctx);
  await requireCredentialRefKeyset(ctx.env.DB, ctx.env);
  const pass = typeof passOrId === 'string' ? await getPass(ctx.env.DB, passOrId) : passOrId;
  if (
    !pass?.releaseId ||
    pass.status !== 'active' ||
    pass.removedAt !== null ||
    pass.deletedAt !== null ||
    pass.testDataQuarantined
  )
    return null;
  const [lifecycle, rawPassJson, walletPass] = await Promise.all([
    getPassLifecycle(ctx.env.DB, pass),
    passJsonAtVersion(ctx.env.DB, pass.id, pass.version),
    readWalletPassSnapshot(ctx.env.DB, {
      orgId: pass.orgId,
      mode: pass.mode,
      passId: pass.id,
    }),
  ]);
  if (
    !lifecycle ||
    lifecycle.removal !== null ||
    !rawPassJson ||
    !walletPass ||
    walletPass.transferPending !== 0 ||
    walletPass.status !== 'active' ||
    walletPass.removedAt !== null ||
    walletPass.deletedAt !== null ||
    walletPass.quarantined !== 0 ||
    walletPass.templateId !== pass.templateId ||
    walletPass.templateVersion !== pass.templateVersion ||
    walletPass.passVersion !== pass.version ||
    walletPass.passRevision !== pass.revision ||
    walletPass.credentialGeneration !== pass.credentialGeneration ||
    walletPass.lifecycleGeneration !== lifecycle.generation ||
    walletPass.issuingReleaseId !== pass.releaseId
  )
    return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawPassJson);
  } catch {
    return null;
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null;
  // The card carries the code: opened from the seal while the stored JSON holds the placeholder.
  // `rawPassJson` stays the stored text, which the compare-and-set fences match.
  let passJson = (await openStored(ctx, pass, decoded as StoredPassJson)) as Record<
    string,
    unknown
  >;
  // The card shows the event running now, as Apple's timed render does; the fences keep the stored text.
  if ('upcomingPassInformation' in passJson) {
    const template = await resolveTemplate(ctx, pass.orgId, pass.templateId, pass.templateVersion);
    const now = ctx.clock.now();
    passJson = timedOrBuilt(
      ctx,
      pass.id,
      passJson as PassJson,
      await guestInputOf(ctx, pass),
      template,
      now,
    ) as Record<string, unknown>;
  }
  if (!canPresent(pass, passJson, ctx.clock.now())) return null;
  return {
    pass,
    lifecycleGeneration: lifecycle.generation,
    credentialGeneration: walletPass.credentialGeneration,
    rawPassJson,
    passJson,
  };
}
