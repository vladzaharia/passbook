import type { AssetEntry } from '../../../passkit/types.ts';
import type { LinkChange } from '../../../shared/contracts/template-releases.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readReleaseAsset } from './release-content.ts';

const MAX_FILES = 20;
const MAX_BYTES = 64 * 1024;
const clip = (s: string) => (s.length > 2000 ? `${s.slice(0, 1999)}…` : s);
const ENTRY = /"((?:[^"\\]|\\.)*)"\s*=\s*"((?:[^"\\]|\\.)*)"\s*;/g;

/** `pass.strings` text by `locale/name`. A file that cannot be read stands in as its hash, so a change still shows. */
export type StringsFiles = Record<string, string>;

/** Reads the localization files of a version, up to 20 files of 64 KB. */
export async function loadStrings(
  ctx: ServiceContext,
  version: { assets: AssetEntry[] } | null,
): Promise<StringsFiles> {
  const out: StringsFiles = {};
  for (const a of (version?.assets ?? []).filter((e) => e.slot === 'strings').slice(0, MAX_FILES)) {
    const key = `${a.locale ?? ''}/${a.name}`;
    if (a.size > MAX_BYTES) {
      out[key] = `(sha1 ${a.sha1})`;
      continue;
    }
    try {
      out[key] = new TextDecoder('utf-8').decode(await readReleaseAsset(ctx, a));
    } catch (err) {
      ctx.log.warn('release_diff.strings_unreadable', {
        code: err instanceof Error ? err.name : 'UNKNOWN',
      });
      out[key] = `(sha1 ${a.sha1})`;
    }
  }
  return out;
}

function entries(text: string): Map<string, string> {
  const out = new Map<string, string>();
  if (text.startsWith('(sha1 ')) out.set('(file)', text);
  for (const m of text.matchAll(ENTRY)) out.set(m[1] as string, m[2] as string);
  return out;
}

/** Each localized string added, removed or changed, as was and now. */
export function stringsChanges(
  a: StringsFiles | undefined,
  b: StringsFiles | undefined,
): LinkChange[] {
  const out: LinkChange[] = [];
  for (const file of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
    const was = entries(a?.[file] ?? '');
    const now = entries(b?.[file] ?? '');
    const label = (k: string) => `${file}: ${k}`;
    for (const [k, v] of now) {
      const old = was.get(k);
      if (old === undefined)
        out.push({ label: clip(label(k)), kind: 'added', from: null, to: clip(v) });
      else if (old !== v)
        out.push({ label: clip(label(k)), kind: 'changed', from: clip(old), to: clip(v) });
    }
    for (const [k, v] of was)
      if (!now.has(k))
        out.push({ label: clip(label(k)), kind: 'removed', from: clip(v), to: null });
  }
  return out;
}
