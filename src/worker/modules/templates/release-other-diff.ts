import type { PassJson } from '../../../passkit/types.ts';
import type { LinkChange } from '../../../shared/contracts/template-releases.ts';
import { clipPair, URL_KEYS } from './release-link-diff.ts';

/** Top-level pass keys that have their own "Pass: x" row. */
export const TOP_KEYS = [
  'logoText',
  'eventLogoText',
  'description',
  'organizationName',
  'associatedStoreIdentifiers',
  'locations',
  'relevantDate',
  'relevantDates',
] as const;

/**
 * What the catch-all leaves out because a reviewer gains nothing from it or another row already
 * shows it. Everything else, new fields included, shows as "Other: <path>".
 */
const SKIP_PASS_ROOT = new Set<string>([
  // Per-pass placeholders: a holder never sees them and no tap goes through them.
  'serialNumber',
  'authenticationToken',
  // Own rows: colours, barcodes, "Pass: x" and link keys.
  'barcode',
  'barcodes',
  'backgroundColor',
  'foregroundColor',
  'labelColor',
  'stripColor',
  'footerBackgroundColor',
  ...TOP_KEYS,
  ...URL_KEYS,
]);
/** Field props with their own row. */
const FIELD_PROPS = new Set([
  'value',
  'label',
  'changeMessage',
  'dataDetectorTypes',
  'attributedValue',
]);
// Own rows, one per binding. Everything else in the manifest (inputs schema, previewOnlyAssets,
// org, blueprint) can change what ships or what an issuer fills in, so it shows.
const SKIP_MANIFEST_ROOT = new Set<string>(['bindings']);
// Gallery listing only: grouping, search terms and the gallery icon.
const SKIP_MANIFEST_DISPLAY = new Set(['group', 'aliases', 'search', 'icon']);

function flatten(node: unknown, path: string, out: Map<string, string>): void {
  const isList = Array.isArray(node);
  if (isList || (typeof node === 'object' && node !== null)) {
    const entries = isList
      ? node.map((v, i) => {
          const key = (v as { key?: unknown } | null)?.key;
          return [typeof key === 'string' ? `[${key}]` : `[${i}]`, v] as const;
        })
      : Object.entries(node as Record<string, unknown>).map(([k, v]) => [`.${k}`, v] as const);
    if (entries.length === 0) out.set(path, isList ? '[]' : '{}');
    for (const [seg, v] of entries) flatten(v, `${path}${seg}`, out);
    return;
  }
  out.set(path, JSON.stringify(node) ?? 'undefined');
}

const firstSegment = (path: string) => path.split(/[.[]/, 1)[0] ?? '';

function skipped(path: string): boolean {
  const leaf = path.split(/[.[]/).pop() ?? '';
  if (path.startsWith('pass.')) {
    if (SKIP_PASS_ROOT.has(firstSegment(path.slice(5)))) return true;
    if (/Fields\[/.test(path) && FIELD_PROPS.has(leaf)) return true;
    return path.startsWith('pass.featuredActions[') && leaf === 'url';
  }
  if (SKIP_MANIFEST_ROOT.has(firstSegment(path.slice(9)))) return true;
  return (
    path.startsWith('template.display.') && SKIP_MANIFEST_DISPLAY.has(firstSegment(path.slice(17)))
  );
}

function leaves(pass: PassJson | null, manifest: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (pass) flatten(pass, 'pass', out);
  if (manifest !== undefined && manifest !== null) flatten(manifest, 'template', out);
  return out;
}

/** Every difference between two versions' pass JSON and manifests that no other row accounts for. */
export function otherChanges(
  from: { passJson: PassJson; manifest?: unknown } | null,
  to: { passJson: PassJson; manifest?: unknown },
): LinkChange[] {
  const a = leaves(from?.passJson ?? null, from?.manifest);
  const b = leaves(to.passJson, to.manifest);
  const out: LinkChange[] = [];
  for (const path of new Set([...a.keys(), ...b.keys()])) {
    const was = a.get(path) ?? null;
    const now = b.get(path) ?? null;
    if (was === now || skipped(path)) continue;
    const [f, t] = clipPair(was, now);
    out.push({
      label: path.slice(0, 200),
      kind: was === null ? 'added' : now === null ? 'removed' : 'changed',
      from: f,
      to: t,
    });
  }
  return out;
}
