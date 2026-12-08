import { SCREEN_ART_LIMITS, type ScreenArtKind } from '../../../shared/contracts/screen-art.ts';
import { POSTER_MESSAGES } from '../../../shared/copy/screen-art.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ScreenArtStore } from './ports.ts';

/** Most shas one reference write may name: the marks and the posters a screen can hold. */
const MAX_REFS = SCREEN_ART_LIMITS.mark.perOrg + SCREEN_ART_LIMITS.poster.perOrg;

/**
 * Reference writes (scanner settings, session overrides, template saves) name art by sha. Each sha
 * must be an active row of the org and of the kind its slot takes; otherwise 422 `SCREEN_ART_UNKNOWN`.
 * This is the message a person reads: the device route and the builders filter again.
 */
export async function requireScreenArt(
  store: ScreenArtStore,
  orgId: string,
  refs: { marks?: readonly string[] | null; posters?: readonly string[] | null },
): Promise<void> {
  const want = new Map<string, ScreenArtKind>();
  for (const sha of refs.marks ?? []) want.set(sha, 'mark');
  for (const sha of refs.posters ?? []) {
    if (want.get(sha) === 'mark') throw unknown();
    want.set(sha, 'poster');
  }
  if (want.size === 0) return;
  if (want.size > MAX_REFS) throw unknown();
  const have = await store.activeBySha(orgId, [...want.keys()]);
  const kinds = new Map(have.map((row) => [row.sha, row.kind]));
  for (const [sha, kind] of want) if (kinds.get(sha) !== kind) throw unknown();
}

const unknown = () =>
  new ValidationError(POSTER_MESSAGES.SCREEN_ART_UNKNOWN, [], 'SCREEN_ART_UNKNOWN');
