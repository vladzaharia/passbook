import { credentialAad, decryptSecret, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Change } from './sync-apply.ts';

// A fetched page of upstream records waits in R2, envelope-encrypted, so Workflows step state holds only a
// ref and counts. The key is fixed by run and page: a retried fetch step overwrites the same object.

const ROOT = 'uploads/connection-sync/';
const DELETE_BATCH = 1000;
const LIST_PAGE = 1000;

export interface PageScope {
  orgId: string;
  connectionId: string;
  runId: string;
  instanceId: string;
  page: number;
}

export const syncPageKey = (s: PageScope): string =>
  `${ROOT}${s.orgId}/${s.connectionId}/${s.runId}/${s.instanceId}/page-${s.page}.json`;

const aadOf = (s: PageScope): string =>
  credentialAad(
    `${s.connectionId}:${s.runId}:${s.instanceId}:${s.page}`,
    s.orgId,
    'connection-sync-page',
  );

export async function putSyncPage(
  ctx: ServiceContext,
  scope: PageScope,
  changes: Change[],
): Promise<string> {
  const ring = await loadKekRing(ctx.env);
  const e = await encryptSecret(ring, JSON.stringify(changes), aadOf(scope));
  const key = syncPageKey(scope);
  await ctx.env.BUCKET.put(
    key,
    JSON.stringify({
      v: 1,
      kek: e.kekVersion,
      iv: toBase64(e.iv),
      dek: toBase64(e.wrappedDek),
      ct: toBase64(e.ciphertext),
    }),
  );
  return key;
}

/** Null when the object is gone; a swapped or corrupt object throws. */
export async function readSyncPage(
  ctx: ServiceContext,
  scope: PageScope,
): Promise<Change[] | null> {
  const object = await ctx.env.BUCKET.get(syncPageKey(scope));
  if (!object) return null;
  const j = JSON.parse(await object.text()) as { kek: number; iv: string; dek: string; ct: string };
  const plain = await decryptSecret(
    await loadKekRing(ctx.env),
    {
      kekVersion: j.kek,
      iv: fromBase64(j.iv),
      wrappedDek: fromBase64(j.dek),
      ciphertext: fromBase64(j.ct),
    },
    aadOf(scope),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as Change[];
}

export async function dropSyncPage(ctx: ServiceContext, scope: PageScope): Promise<void> {
  await ctx.env.BUCKET.delete(syncPageKey(scope));
}

/** Pages left by a run that failed or was superseded before it applied them. Returns the objects removed. */
export async function sweepSyncPages(ctx: ServiceContext, olderThan: number): Promise<number> {
  let removed = 0;
  let cursor: string | undefined;
  do {
    const listed = await ctx.env.BUCKET.list({
      prefix: ROOT,
      limit: LIST_PAGE,
      ...(cursor ? { cursor } : {}),
    });
    const keys = listed.objects.filter((o) => o.uploaded.getTime() < olderThan).map((o) => o.key);
    for (let i = 0; i < keys.length; i += DELETE_BATCH) {
      await ctx.env.BUCKET.delete(keys.slice(i, i + DELETE_BATCH));
    }
    removed += keys.length;
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  return removed;
}
