import type { AssetEntry } from '../../../passkit/types.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { screenArtCandidates } from './repo-screen-art.ts';

/** Slots a screen may draw. Personalization (thumbnail, holder photo), stamps and print art are never listed. */
const SLOTS = new Set<AssetEntry['slot']>(['logo', 'strip', 'background', 'icon']);
export const SCREEN_ART_MAX_BYTES = 512 * 1024;
const SCALES = { '1x': 1, '2x': 2, '3x': 3 } as const;
export type ScreenArtScale = keyof typeof SCALES;

/** One body for every miss, so a refusal says nothing about why. */
export const screenArtMissing = () => new NotFoundError('Image not found.', 'IMAGE_NOT_FOUND');

const servable = (entry: AssetEntry) =>
  SLOTS.has(entry.slot) &&
  !entry.override &&
  !entry.locale &&
  entry.stamps === undefined &&
  entry.name.endsWith('.png') &&
  entry.size <= SCREEN_ART_MAX_BYTES &&
  entry.source.kind === 'r2';

function miss(ctx: ServiceContext, orgId: string, code: string): never {
  ctx.log.warn('scan.screen_art.miss', { orgId, code });
  throw screenArtMissing();
}

/**
 * An image of an active template of the device's own org, by sha256. `s` picks the stored variant
 * of the same slot at that scale or the next smaller one; there is no resizing. Any miss, whatever
 * its cause, is the same 404.
 */
export async function openScreenArt(
  ctx: ServiceContext,
  actor: ScanActor,
  sha: string,
  scale: ScreenArtScale | undefined,
  ifNoneMatch: string | undefined,
): Promise<Response> {
  const [found] = await screenArtCandidates(ctx.env.DB, actor.orgId, sha);
  if (!found) return miss(ctx, actor.orgId, 'SCREEN_ART_UNKNOWN');
  const name = found.hashes.find((digest) => digest.sha256 === sha)?.name;
  const own = found.assets.find((entry) => entry.name === name);
  if (!own || !servable(own)) return miss(ctx, actor.orgId, 'SCREEN_ART_NOT_SERVABLE');
  const wanted = scale ? SCALES[scale] : own.scale;
  const variant = found.assets
    .filter((entry) => entry.slot === own.slot && entry.scale <= wanted && servable(entry))
    .sort((a, b) => b.scale - a.scale)[0];
  const chosen = variant ?? own;
  const source = chosen.source;
  if (source.kind !== 'r2') return miss(ctx, actor.orgId, 'SCREEN_ART_NOT_SERVABLE');
  const stored = await ctx.env.BUCKET.get(source.key);
  if (!stored) return miss(ctx, actor.orgId, 'SCREEN_ART_NO_FILE');
  // A variant has its own sha; the response is named by the bytes it carries.
  const etag = `"${found.hashes.find((digest) => digest.name === chosen.name)?.sha256 ?? sha}"`;
  const headers = {
    'content-type': 'image/png',
    'cache-control': 'private, max-age=31536000, immutable',
    etag,
    'x-content-type-options': 'nosniff',
  };
  if (ifNoneMatch === etag) {
    await stored.body.cancel();
    return new Response(null, { status: 304, headers });
  }
  return new Response(stored.body, { headers });
}
