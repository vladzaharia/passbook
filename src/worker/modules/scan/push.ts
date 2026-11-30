import type { z } from 'zod';
import type {
  ScanPushPayloadSchema,
  ScanPushStateSchema,
  ScanPushSubscribeSchema,
} from '../../../shared/contracts/scan-push.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { baseUrl } from '../../platform/env.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createSafeFetch, platformHostsOf } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolverFor } from '../webhooks/resolver-memo.ts';
import type { ScanActor } from './guard.ts';
import { sendWebPush, type VapidConfig } from './push-webpush.ts';
import {
  deleteById,
  deleteSubscription,
  hasSubscription,
  markFailed,
  markOk,
  open,
  responderSubscriptions,
  seal,
  upsertSubscription,
} from './repo-push.ts';

const MAX_FAILURES = 5;
export const PUSH_TIMEOUT_MS = 5_000;

/** Push is off unless both VAPID secrets are set. */
export function vapidOf(ctx: ServiceContext): VapidConfig | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = ctx.env;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: baseUrl(ctx.env) };
}

function who(actor: ScanActor) {
  const scannerId = actor.scanner?.id;
  const staffId = actor.staff?.id;
  if (actor.principal !== 'scanner' || !scannerId || !staffId)
    throw new ForbiddenError('Sign in on this device first.');
  return { scannerId, staffId };
}

export async function pushState(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<z.infer<typeof ScanPushStateSchema>> {
  const { scannerId, staffId } = who(actor);
  return {
    publicKey: vapidOf(ctx)?.publicKey ?? null,
    subscribed: await hasSubscription(ctx.env.DB, actor.orgId, scannerId, staffId),
  };
}

export async function subscribePush(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof ScanPushSubscribeSchema>,
) {
  const { scannerId, staffId } = who(actor);
  const id = ctx.ids.id();
  const ring = await loadKekRing(ctx.env);
  await upsertSubscription(ctx.env.DB, {
    id,
    orgId: actor.orgId,
    mode: actor.mode,
    scannerId,
    staffId,
    endpointEnc: await seal(ring, id, actor.orgId, body.endpoint),
    keysEnc: await seal(ring, id, actor.orgId, JSON.stringify(body.keys)),
    now: ctx.clock.now(),
  });
  return pushState(ctx, actor);
}

export async function unsubscribePush(ctx: ServiceContext, actor: ScanActor) {
  const { scannerId, staffId } = who(actor);
  await deleteSubscription(ctx.env.DB, actor.orgId, scannerId, staffId);
  return pushState(ctx, actor);
}

/**
 * Tells the session's responder devices that help is needed, with ids only. Never throws: the request
 * row and the hub doorbell are the truth. A 404 or 410, or 5 failures in a row, delete the subscription.
 */
export async function pushHelp(
  ctx: ServiceContext,
  at: { orgId: string; mode: ScanActor['mode']; sessionId: string; scannerId: string },
  helpId: string,
): Promise<number> {
  const vapid = vapidOf(ctx);
  if (!vapid) return 0;
  const db = ctx.env.DB;
  let sent = 0;
  try {
    const rows = await responderSubscriptions(db, {
      orgId: at.orgId,
      mode: at.mode,
      sessionId: at.sessionId,
      excludeScannerId: at.scannerId,
    });
    const ring = await loadKekRing(ctx.env);
    const post = createSafeFetch({
      platformHosts: platformHostsOf(ctx.env),
      timeoutMs: PUSH_TIMEOUT_MS,
      discardBody: true,
      resolver: resolverFor(ctx.env, () => ctx.clock.now()),
    });
    for (const row of rows) {
      try {
        const payload: z.infer<typeof ScanPushPayloadSchema> = {
          type: 'help',
          id: helpId,
          scannerId: row.scanner_id,
        };
        const endpoint = await open(ring, row.id, row.org_id, row.endpoint_enc);
        const keys = JSON.parse(await open(ring, row.id, row.org_id, row.keys_enc));
        const status = await sendWebPush(
          post,
          vapid,
          { endpoint, keys },
          payload,
          Math.floor(ctx.clock.now() / 1000),
        );
        if (status === 0)
          ctx.log.warn('scan.push.send_failed', { orgId: row.org_id, code: 'SCAN_PUSH_SEND' });
        if (status >= 200 && status < 300) {
          sent++;
          await markOk(db, row.id, ctx.clock.now());
        } else if (status === 404 || status === 410) {
          await deleteById(db, row.org_id, row.id);
        } else if ((await markFailed(db, row.id)) >= MAX_FAILURES) {
          await deleteById(db, row.org_id, row.id);
        }
      } catch {
        // An unreadable row is counted like a failed send, so it is pruned and the others still go.
        ctx.log.warn('scan.push.row_failed', { orgId: row.org_id, code: 'SCAN_PUSH_ROW' });
        if ((await markFailed(db, row.id)) >= MAX_FAILURES)
          await deleteById(db, row.org_id, row.id);
      }
    }
  } catch {
    ctx.log.warn('scan.push.failed', { orgId: at.orgId, code: 'SCAN_PUSH_FAILED' });
  }
  return sent;
}
