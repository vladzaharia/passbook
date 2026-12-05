import type { Overlay } from '../catalog/types.ts';
import { RATER_VERSION, type StatementAdjustment } from './rate/rate-statement.ts';
import type { RateInput } from './rate/types.ts';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const normalize = (v: unknown): Json | undefined => {
  if (v === undefined || typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new RangeError('canonical JSON takes finite numbers');
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => normalize(x) ?? null);
  if (typeof v === 'object') {
    const out: { [k: string]: Json } = {};
    for (const k of Object.keys(v).sort(cmp)) {
      const n = normalize((v as Record<string, unknown>)[k]);
      if (n !== undefined) out[k] = n;
    }
    return out;
  }
  throw new RangeError('canonical JSON takes plain data');
};

/** JSON with sorted keys and no undefined values: the same data always gives the same text. */
export const canonicalJson = (value: unknown): string => JSON.stringify(normalize(value) ?? null);

const by = <T>(rows: readonly T[] | undefined, key: (r: T) => string): T[] | undefined =>
  rows && [...rows].sort((a, b) => cmp(key(a), key(b)));

const pad = (n: number | undefined): string => String(n ?? -1).padStart(9, '0');

/** One rating input as the hash sees it: the catalog by version, the overlay by id and accepted revision, arrays in a fixed order. */
const ratingInputOf = (input: RateInput, overlayRevision: number | null) => {
  const { catalog, overlay, ...rest } = input;
  const ref = (o: Overlay) => {
    if (overlayRevision === null) throw new RangeError('an overlay needs its revision');
    return { id: o.id, revision: overlayRevision };
  };
  return {
    ...rest,
    catalogVersion: catalog.version,
    overlay: overlay ? ref(overlay) : undefined,
    addons: by(input.addons, (a) => `${a.id}|${pad(a.fromDay)}|${a.plan ?? ''}`),
    credits: by(input.credits, (c) => c.id),
    eventPasses: by(input.eventPasses, (e) => `${e.size}|${pad(e.attendees)}`),
  };
};

/** The text the rating hash covers: `{v, closing, opening, adjustments}` (S1 section 3). It holds no clock reading. */
export const ratingInputText = (parts: {
  closing: RateInput;
  opening: RateInput;
  adjustments?: readonly StatementAdjustment[];
  /** The accepted revision of each part's overlay: the closing and the opening period can differ. */
  closingOverlayRevision?: number | null;
  openingOverlayRevision?: number | null;
}): string =>
  canonicalJson({
    v: RATER_VERSION,
    closing: ratingInputOf(parts.closing, parts.closingOverlayRevision ?? null),
    opening: ratingInputOf(parts.opening, parts.openingOverlayRevision ?? null),
    adjustments: by(
      parts.adjustments ?? [],
      (a) =>
        `${a.sourceId}|${pad(a.sourceRevision)}|${a.plan ?? ''}|${a.addonId ?? ''}|${a.meter ?? ''}|${pad(a.amountMinor)}`,
    ),
  });

/** sha256 hex of `ratingInputText`; `statement.rating_input_hash`. */
export const ratingInputHash = async (
  parts: Parameters<typeof ratingInputText>[0],
): Promise<string> => {
  const bytes = new TextEncoder().encode(ratingInputText(parts));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
};
