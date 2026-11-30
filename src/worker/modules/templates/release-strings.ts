import { decodeStrings, parseStrings } from '../../../passkit/schema/strings.ts';
import type { AssetEntry } from '../../../passkit/types.ts';
import type { LinkChange } from '../../../shared/contracts/template-releases.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readReleaseAsset } from './release-content.ts';
import { clipPair } from './release-link-diff.ts';

export const MAX_STRINGS_READ = 20;
export const MAX_STRINGS_BYTES = 64 * 1024;

/**
 * One localization file. `entries` is null when it was not read or parsed (over the read cap, too
 * large, unreadable, or not valid strings); the sha1 still says whether it changed.
 */
export interface StringsFile {
  sha1: string;
  entries: Record<string, string> | null;
}
/** By `locale/name`. */
export type StringsFiles = Record<string, StringsFile>;

/** Reads the localization files of a version: up to 20 are parsed, every one is listed with its sha1. */
export async function loadStrings(
  ctx: ServiceContext,
  version: { assets: AssetEntry[] } | null,
): Promise<StringsFiles> {
  const out: StringsFiles = {};
  const files = (version?.assets ?? []).filter((e) => e.slot === 'strings');
  for (const [i, a] of files.entries()) {
    const file: StringsFile = { sha1: a.sha1, entries: null };
    out[`${a.locale ?? ''}/${a.name}`] = file;
    if (i >= MAX_STRINGS_READ || a.size > MAX_STRINGS_BYTES) continue;
    try {
      const decoded = decodeStrings(await readReleaseAsset(ctx, a));
      if (!decoded.ok) continue;
      const parsed = parseStrings(decoded.text);
      if (!parsed.error) file.entries = Object.fromEntries(parsed.entries);
    } catch (err) {
      ctx.log.warn('release_diff.strings_unreadable', {
        code: err instanceof Error ? err.name : 'UNKNOWN',
      });
    }
  }
  return out;
}

const row = (label: string, from: string | null, to: string | null): LinkChange => {
  const [f, t] = clipPair(from, to);
  return {
    label: label.slice(0, 200),
    kind: from === null ? 'added' : to === null ? 'removed' : 'changed',
    from: f,
    to: t,
  };
};

/** Each localized string added, removed or changed, and a `(file)` row whenever a file's bytes differ without an entry row to say why. */
export function stringsChanges(
  a: StringsFiles | undefined,
  b: StringsFiles | undefined,
): LinkChange[] {
  const out: LinkChange[] = [];
  for (const file of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
    const was = a?.[file];
    const now = b?.[file];
    const before = out.length;
    const w = was?.entries ?? {};
    const n = now?.entries ?? {};
    if ((!was || was.entries) && (!now || now.entries)) {
      for (const [k, v] of Object.entries(n)) {
        if (w[k] === undefined) out.push(row(`${file}: ${k}`, null, v));
        else if (w[k] !== v) out.push(row(`${file}: ${k}`, w[k], v));
      }
      for (const [k, v] of Object.entries(w))
        if (n[k] === undefined) out.push(row(`${file}: ${k}`, v, null));
    }
    if (was?.sha1 !== now?.sha1 && (out.length === before || !was || !now))
      out.push(
        row(`${file}: (file)`, was ? `sha1 ${was.sha1}` : null, now ? `sha1 ${now.sha1}` : null),
      );
  }
  return out;
}
