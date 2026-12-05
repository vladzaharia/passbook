import { batch } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import {
  cancelOpenAdmits,
  type HandlePurpose,
  insertAdmitOnce,
  insertHandleStmt,
  purgeLapsedStmt,
  spendHandle,
  type UsedHandle,
} from './repo-handles.ts';

export const HANDLE_TTL_MS = 60_000;

function scannerIdOf(actor: ScanActor): string {
  if (!actor.scanner) throw new Error('A Lobby handle needs a device.');
  return actor.scanner.id;
}

export interface HandleRequest {
  passId: string;
  purpose: HandlePurpose;
  helpRequestId?: string;
  /** Only `admit` outlives a minute (K-D18). */
  ttlMs?: number;
}

/** Single-use tokens for one device: what the kiosk is sent in place of a pass id. Only a hash is stored. */
export async function issueHandles(
  ctx: ServiceContext,
  actor: ScanActor,
  items: readonly HandleRequest[],
): Promise<string[]> {
  const now = ctx.clock.now();
  const scannerId = scannerIdOf(actor);
  const tokens = items.map(() => ctx.ids.token(24));
  const rows = await Promise.all(tokens.map((t) => sha256Hex(t)));
  await batch(ctx.env.DB, [
    purgeLapsedStmt(ctx.env.DB, scannerId, now),
    ...items.map((item, i) =>
      insertHandleStmt(ctx.env.DB, {
        tokenHash: rows[i] ?? '',
        orgId: actor.orgId,
        mode: actor.mode,
        scannerId,
        passId: item.passId,
        purpose: item.purpose,
        helpRequestId: item.helpRequestId ?? null,
        createdAt: now,
        expiresAt: now + (item.ttlMs ?? HANDLE_TTL_MS),
      }),
    ),
  ]);
  return tokens;
}

/**
 * Spends handles in order. Null when any is unknown, spent, lapsed, of another device, org or mode, or of
 * another purpose; the ones spent before it stay spent.
 */
export async function spendHandles(
  ctx: ServiceContext,
  actor: ScanActor,
  tokens: readonly string[],
  purposes: readonly HandlePurpose[],
): Promise<UsedHandle[] | null> {
  const scannerId = scannerIdOf(actor);
  const used: UsedHandle[] = [];
  for (const token of tokens) {
    const handle = await spendHandle(ctx.env.DB, {
      tokenHash: await sha256Hex(token),
      orgId: actor.orgId,
      mode: actor.mode,
      scannerId,
      purposes,
      now: ctx.clock.now(),
    });
    if (!handle) return null;
    used.push(handle);
  }
  return used;
}

/** The request's single `admit` handle, or null when it was issued already (K-D18). */
export async function issueAdmitHandle(
  ctx: ServiceContext,
  actor: ScanActor,
  item: { passId: string; helpRequestId: string; ttlMs: number },
): Promise<string | null> {
  const now = ctx.clock.now();
  const token = ctx.ids.token(24);
  const made = await insertAdmitOnce(ctx.env.DB, {
    tokenHash: await sha256Hex(token),
    orgId: actor.orgId,
    mode: actor.mode,
    scannerId: scannerIdOf(actor),
    passId: item.passId,
    purpose: 'admit',
    helpRequestId: item.helpRequestId,
    createdAt: now,
    expiresAt: now + item.ttlMs,
  });
  return made ? token : null;
}

/**
 * Any other act of a kiosk ends its open `kiosk_admit`, so a grant never greets the next guest (K-D18).
 * `except` is the request a confirm is redeeming.
 */
export async function cancelAdmitOnAct(
  ctx: ServiceContext,
  actor: ScanActor,
  except: string | null = null,
): Promise<void> {
  const ended = await cancelOpenAdmits(
    ctx.env.DB,
    { orgId: actor.orgId, mode: actor.mode, scannerId: scannerIdOf(actor) },
    except,
  );
  if (ended.length > 0)
    ctx.log.info('scan.help.cancelled', { orgId: actor.orgId, code: 'kiosk_admit' });
}
