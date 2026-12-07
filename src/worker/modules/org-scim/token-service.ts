import type { z } from 'zod';
import type { OrgScimTokenSchema } from '../../../shared/contracts/org-scim.ts';
import type { Actor } from '../../platform/context.ts';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { assertNotPreviewOnly } from '../developer/fence.ts';
import * as repo from './repo.ts';
import { mailScimTokenChange } from './token-notice.ts';

const entry = (actor: Actor, orgId: string, action: string, id: string, tokenId = id) => ({
  ...auditActor(actor),
  orgId,
  action,
  targetType: 'org_scim_token',
  targetId: id,
  detail: { tokenId },
});

/**
 * Makes the org's SCIM token and retires the one before it. The plaintext is returned here and nowhere else:
 * only its SHA-256 (for the lookup) and a sealed copy are stored.
 */
export async function mintOrgScimToken(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  origin: string,
): Promise<z.infer<typeof OrgScimTokenSchema>> {
  await assertNotPreviewOnly(ctx.env.DB, orgId);
  await requireEntitled(ctx, orgId, 'members.sync');
  const id = ctx.ids.id();
  const now = ctx.clock.now();
  const token = `scim_${ctx.ids.token(32)}`;
  const envelope = await encryptSecret(
    await loadKekRing(ctx.env),
    token,
    credentialAad(id, orgId, 'org-scim-token'),
  );
  await repo.insertToken(
    ctx,
    { id, orgId, hash: await sha256Hex(token), envelope, by: actor.id ?? 'system', now },
    entry(actor, orgId, 'org_scim_token.mint', id),
  );
  ctx.waitUntil(mailScimTokenChange(ctx, orgId, 'made'));
  return { token, baseUrl: `${origin}/scim/orgs/${orgId}/v2`, createdAt: now };
}

/** True when a token was live. The directory's next call answers 401. */
export async function revokeOrgScimToken(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
): Promise<boolean> {
  const live = await repo.liveTokenId(ctx.env.DB, orgId);
  const revoked = await repo.revokeToken(
    ctx,
    orgId,
    ctx.clock.now(),
    entry(actor, orgId, 'org_scim_token.revoke', orgId, live ?? orgId),
  );
  if (revoked) ctx.waitUntil(mailScimTokenChange(ctx, orgId, 'revoked'));
  return revoked;
}
