import type { ServiceContext } from '../../platform/service-context.ts';
import { guestCodeSlot, reserveGuestCode } from '../kiosk/guest-code.ts';
import { deleteOtherGuestCodes } from '../kiosk/repo-guest-codes.ts';
import { settleGuestCode } from '../kiosk/rotate-guest-code.ts';
import { buildTransfer, type TransferBuild } from './credential-transfer-build.ts';
import {
  GUEST_CODE_KIND,
  GUEST_CODE_SENTINEL,
  type GuestCodeSeal,
  sealGuestCode,
} from './guest-code-seal.ts';
import type { ConnectionTransferContent, TransferPass } from './repo-credential-transfer-read.ts';
import { resolveTemplate } from './template-resolve.ts';

/**
 * The finishing build of a transfer. The guest code field belongs to the server: a transferred value for
 * it is refused, an empty one keeps the stored mark, and a pass that has a guest code gets a new one, so the
 * previous holder's code stops opening the kiosk. `settle` moves the digest row once the batch is written.
 */
export async function buildFinishedTransfer(
  ctx: ServiceContext,
  source: TransferPass,
  release: Parameters<typeof buildTransfer>[2],
  captured: ConnectionTransferContent,
): Promise<{ build: TransferBuild; settle: () => Promise<void> }> {
  const p = source.pass;
  const template = await resolveTemplate(ctx, p.orgId, p.templateId, release.version);
  const field = template.manifest.scan?.roles?.guestCode;
  const held = field ? p.personalization[field] : undefined;
  const given = field ? captured.personalization[field] : undefined;
  if (field && typeof given === 'string' && given !== '' && given !== held)
    throw GUEST_CODE_KIND.reserved();
  const content =
    field && typeof held === 'string' && given !== held
      ? { ...captured, personalization: { ...captured.personalization, [field]: held } }
      : captured;
  const none = { settle: async () => {} };
  if (held !== GUEST_CODE_SENTINEL)
    return { build: await buildTransfer(ctx, source, release, content), ...none };
  const slot = await guestCodeSlot(ctx, {
    orgId: p.orgId,
    manifest: template.manifest,
    input: p.personalization,
    createdAt: p.createdAt,
  });
  if (!slot) {
    // No code can be issued: the old one is revoked with the batch and the new holder gets none.
    const bare = field
      ? { ...content, personalization: { ...content.personalization, [field]: '' } }
      : content;
    const built = await buildTransfer(ctx, source, release, bare);
    return {
      build: { ...built, credentials: { ...built.credentials, guestSeal: null } },
      settle: async () => {
        await deleteOtherGuestCodes(ctx.env.DB, p, '');
      },
    };
  }
  const reserved = await reserveGuestCode(ctx, {
    orgId: p.orgId,
    mode: p.mode,
    passId: p.id,
    expiresAt: slot.expiresAt,
  });
  const seal: GuestCodeSeal = await sealGuestCode(ctx.env, reserved.code, {
    passId: p.id,
    orgId: p.orgId,
    digest: reserved.digest,
  });
  return {
    build: await buildTransfer(ctx, source, release, content, { code: reserved.code, seal }),
    settle: async () => {
      await settleGuestCode(ctx, p, slot);
    },
  };
}
