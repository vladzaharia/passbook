import type { TemplateManifest } from '../../../passkit/types.ts';
import { deepFreeze } from './freeze.ts';
import { type ManifestCache, manifestCacheKey } from './repo-template-manifests.ts';

export interface HistoryManifest {
  version: string;
  manifest: TemplateManifest;
}

// Keep parsed values only for the lifetime of their request's raw cache.
const parsed = new WeakMap<
  ManifestCache,
  Map<string, { raw: string; snapshot: HistoryManifest | null }>
>();
const immutable = new WeakSet<HistoryManifest>();

function parse(raw: string, version: string): HistoryManifest | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const snapshot = deepFreeze({ version, manifest: value as TemplateManifest });
    immutable.add(snapshot);
    return snapshot;
  } catch {
    return null;
  }
}

export function manifestOf(
  cache: ManifestCache,
  org: string,
  template: string | null,
  version: string | null,
): HistoryManifest | null {
  if (!template || !version) return null;
  const key = manifestCacheKey({ orgId: org, templateId: template, version });
  const raw = cache.get(key);
  if (!raw) return null;
  let entries = parsed.get(cache);
  if (!entries) {
    entries = new Map();
    parsed.set(cache, entries);
  }
  const entry = entries.get(key);
  if (entry?.raw === raw) return entry.snapshot;
  const snapshot = parse(raw, version);
  entries.set(key, { raw, snapshot });
  return snapshot;
}

/** A caller's frozen wrapper can still contain mutable actions and input schemas. */
export function snapshotManifest(
  source: HistoryManifest | null | undefined,
): HistoryManifest | null {
  if (!source) return null;
  if (immutable.has(source)) return source;
  return { version: source.version, manifest: structuredClone(source.manifest) };
}
