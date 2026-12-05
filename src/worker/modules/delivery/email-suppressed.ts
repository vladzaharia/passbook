import type { ServiceContext } from '../../platform/service-context.ts';
import { finishOutbox } from './repo-outbox-processing.ts';
import { suppressionOf, unsubscribeToken } from './suppression.ts';
import { noteSuppressed } from './suppression-note.ts';

export const SUPPRESSED_CODE = 'RECIPIENT_SUPPRESSED';

/**
 * The holder's unsubscribe link and the one-click headers that go with it. Email Sending rejects a
 * List-Unsubscribe without an https URI (E_HEADER_VALUE_INVALID), which would fail the whole send,
 * so the headers go only with an https link; the link in the body stays either way.
 */
export async function unsubscribeFor(
  ctx: ServiceContext,
  base: string,
  orgId: string,
  to: string,
): Promise<{ url: string; headers: Record<string, string> }> {
  const url = `${base}/u/${await unsubscribeToken(ctx.env, orgId, to)}`;
  if (!url.startsWith('https://')) return { url, headers: {} };
  return {
    url,
    headers: {
      'List-Unsubscribe': `<${url}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

/** True when `to` is suppressed for the org (or the platform): the outbox row ends cancelled, counted, no send. */
export async function cancelIfSuppressed(
  ctx: ServiceContext,
  row: { id: string },
  lease: string,
  orgId: string,
  to: string,
): Promise<boolean> {
  const scope = await suppressionOf(ctx.env, orgId, to);
  if (!scope) return false;
  noteSuppressed(ctx.env, orgId, scope, ctx.log);
  await finishOutbox(ctx.env.DB, row.id, lease, 'cancelled', ctx.clock.now(), SUPPRESSED_CODE);
  return true;
}
