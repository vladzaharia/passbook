import type { Mode } from '../../../shared/contracts/common.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tagRefByRefHash } from './repo-tag-writes.ts';
import { tagRef } from './tag-ref.ts';
import { refHash, refOfLink } from './tag-write-ref.ts';

/**
 * A tap that carries a written link must come from the tag the link was written to. The link names a tag of
 * this org and mode by its ref; the UID names one too. When they differ the tag was copied or tampered with:
 * `TAG_MISMATCH`. A link that names no tag here, or of another org, is not a written link and is read as before.
 * `onMismatch` gets the UID's ref first, so the door can count it; the log and the caller see the hint only.
 */
export async function assertLinkMatches(
  ctx: ServiceContext,
  who: { orgId: string; mode: Mode },
  uid: string,
  link: string | undefined,
  onMismatch?: (ref: string) => Promise<void>,
): Promise<void> {
  const ref = refOfLink(link);
  if (!ref) return;
  const named = await tagRefByRefHash(
    ctx.env.DB,
    who.orgId,
    who.mode,
    await refHash(ctx.env, who.orgId, who.mode, ref),
  );
  const read = named ? await tagRef(ctx.env, who.orgId, who.mode, uid) : null;
  if (named && read && named !== read.ref) {
    ctx.log.warn('nfc.tag_write.mismatch', {
      orgId: who.orgId,
      code: 'TAG_MISMATCH',
      hint: read.hint,
    });
    await onMismatch?.(read.ref);
    throw new ConflictError('This tag does not match its link. Use another tag.', 'TAG_MISMATCH');
  }
}
