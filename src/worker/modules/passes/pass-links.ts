import { revealToken } from '../../platform/capability-token.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { isPreviewOnlyOrg, testPreviewUrl } from '../developer/fence.ts';
import { hasActiveBadgeLink } from './repo-linked.ts';
import type { Pass } from './repo.ts';

/**
 * Who asks for a pass's live link. `view` is every ordinary reader (DTOs, CSV, mail, pages): a linked
 * staff badge pass gives them nothing, because the link's single use is its credential. `resend` is
 * the stepped-up admin's resend or rotate (`assertLinkedDeliveryAdmin` already passed), the one
 * path that mails the link of a linked pass.
 */
export type LinkAudience = 'view' | 'resend';

export interface PassLinks {
  publicUrl: string;
  downloadUrl: string;
  /** Image base: embeds the token, so there is none for a linked pass. */
  assetBaseUrl: string;
}

/**
 * The only place a pass's plain link token is revealed or put in a URL. Null when the pass is a
 * linked badge pass and the audience is `view`.
 */
export async function passLinkToken(
  ctx: ServiceContext,
  pass: Pick<Pass, 'id' | 'orgId' | 'downloadToken'>,
  audience: LinkAudience,
): Promise<string | null> {
  if (audience === 'view' && (await hasActiveBadgeLink(ctx.env.DB, pass.id))) return null;
  return revealToken(ctx.env, 'pass', pass.id, pass.orgId, pass.downloadToken);
}

/** The pass's links; `token` is the plain token when the caller just made it (a rotate). */
export async function passLinks(
  ctx: ServiceContext,
  pass: Pass,
  audience: LinkAudience,
  token?: string,
): Promise<PassLinks | null> {
  const plain = token ?? (await passLinkToken(ctx, pass, audience));
  if (plain === null) return null;
  const base = baseUrl(ctx.env);
  // A developer org's pass has no file to add: its download link is the TEST preview page.
  const previewOnly = await isPreviewOnlyOrg(ctx.env.DB, pass.orgId);
  return {
    publicUrl: `${base}/p/${plain}`,
    downloadUrl: previewOnly
      ? await testPreviewUrl(ctx.env, base, pass, ctx.clock.now())
      : `${base}/p/${plain}/pass.pkpass`,
    assetBaseUrl: `${base}/p/${plain}/assets/`,
  };
}
