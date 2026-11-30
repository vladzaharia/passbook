import { FIELD_GROUPS } from '../../../passkit/schema/constants.ts';
import type { AssetEntry, PassJson } from '../../../passkit/types.ts';
import type { ReleaseChange, TemplateReleaseImpact } from '../../../shared/contracts/index.ts';
import { linkChanges } from './release-link-diff.ts';
import { otherChanges, TOP_KEYS } from './release-other-diff.ts';
import { type StringsFiles, stringsChanges } from './release-strings.ts';

type Diff = TemplateReleaseImpact['diff'];
type Side = { label: string | null; value: string };

// Every field array the schema knows, so a new area cannot be missed: "additionalInfoFields" is "Additional info".
const areaName = (area: string) => {
  const words = area
    .replace(/Fields$/, '')
    .replace(/([A-Z])/g, ' $1')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const FIELD_AREAS = FIELD_GROUPS.map((a) => [a, areaName(a)] as const);
const STYLES = [
  'generic',
  'posterGeneric',
  'storeCard',
  'coupon',
  'eventTicket',
  'boardingPass',
] as const;
const COLORS = [
  ['backgroundColor', 'Background'],
  ['foregroundColor', 'Text'],
  ['labelColor', 'Labels'],
  ['stripColor', 'Strip'],
  ['footerBackgroundColor', 'Footer'],
] as const;
/** Rows sent per list. The reviewer sees 50 and can expand to all of them; the true count of the rest is `more`. */
const MAX_CHANGES = 500;

const text = (value: unknown): string =>
  typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value);

function change(label: string, from: string | null, to: string | null): ReleaseChange {
  return { label, kind: from === null ? 'added' : to === null ? 'removed' : 'changed', from, to };
}

/** Fields are keyed by area and their stable key; the label is shown, and a label edit is its own change. */
function fieldMap(pass: PassJson): Map<string, Side & { name: string }> {
  const out = new Map<string, Side & { name: string }>();
  for (const style of STYLES) {
    const fields = pass[style] as Record<string, unknown> | undefined;
    if (!fields) continue;
    for (const [area, name] of FIELD_AREAS) {
      const list = fields[area];
      if (!Array.isArray(list)) continue;
      for (const f of list as {
        key?: string;
        label?: unknown;
        value?: unknown;
        changeMessage?: unknown;
        dataDetectorTypes?: unknown;
        attributedValue?: unknown;
      }[])
        if (f.key) {
          const label = typeof f.label === 'string' && f.label ? f.label : null;
          out.set(`${style}:${area}:${f.key}`, {
            name: `${name}: ${label ?? f.key}`,
            label,
            value: text(f.value),
          });
          for (const [prop, name2] of [
            ['changeMessage', 'change message'],
            ['dataDetectorTypes', 'detectors'],
            ['attributedValue', 'rich text'],
          ] as const)
            if (f[prop] !== undefined)
              out.set(`${style}:${area}:${f.key}:${prop}`, {
                name: `${name}: ${label ?? f.key} (${name2})`,
                label: null,
                value: text(f[prop]),
              });
        }
    }
  }
  return out;
}

function fieldChanges(a: PassJson | null, b: PassJson): ReleaseChange[] {
  const before = a ? fieldMap(a) : new Map<string, Side & { name: string }>();
  const after = fieldMap(b);
  const out: ReleaseChange[] = [];
  for (const [key, now] of after) {
    const was = before.get(key);
    if (!was) out.push(change(now.name, null, now.value));
    else {
      if (was.value !== now.value) out.push(change(now.name, was.value, now.value));
      if (was.label !== now.label)
        out.push(change(`${now.name} (label)`, was.label ?? '', now.label ?? ''));
    }
  }
  for (const [key, was] of before) if (!after.has(key)) out.push(change(was.name, was.value, null));
  return out;
}

function topChanges(a: PassJson | null, b: PassJson): ReleaseChange[] {
  const out: ReleaseChange[] = [];
  for (const key of TOP_KEYS) {
    const was = a?.[key as keyof PassJson];
    const now = b[key as keyof PassJson];
    const x = was === undefined ? null : text(was);
    const y = now === undefined ? null : text(now);
    if (x !== y) out.push(change(`Pass: ${key}`, x, y));
  }
  return out;
}

const imageSize = (a: AssetEntry) =>
  a.width && a.height ? `${a.width}×${a.height}` : `${a.size} bytes`;

function imageChanges(a: AssetEntry[] | null, b: AssetEntry[]): ReleaseChange[] {
  const isImage = (e: AssetEntry) => e.slot !== 'strings' && e.slot !== 'other';
  const before = new Map((a ?? []).filter(isImage).map((e) => [e.name, e]));
  const after = new Map(b.filter(isImage).map((e) => [e.name, e]));
  const out: ReleaseChange[] = [];
  for (const [name, now] of after) {
    const was = before.get(name);
    if (!was) out.push(change(name, null, imageSize(now)));
    else if (was.sha1 !== now.sha1) out.push(change(name, imageSize(was), imageSize(now)));
  }
  for (const [name, was] of before)
    if (!after.has(name)) out.push(change(name, imageSize(was), null));
  return out;
}

function barcodesOf(pass: PassJson | null): Record<string, string>[] {
  const list = pass?.barcodes ?? (pass?.barcode ? [pass.barcode] : []);
  return list.map((code) => ({
    Format: text(code.format),
    Message: text(code.message),
    'Alt text': text(code.altText),
    Encoding: text(code.messageEncoding),
  }));
}

function barcodeChanges(a: PassJson | null, b: PassJson): ReleaseChange[] {
  const before = barcodesOf(a);
  const after = barcodesOf(b);
  const many = Math.max(before.length, after.length) > 1;
  const out: ReleaseChange[] = [];
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const was = before[i];
    const now = after[i];
    const prefix = many ? `Barcode ${i + 1}: ` : '';
    if (!was && now)
      out.push(change(`${prefix || 'Barcode'}${many ? 'Format' : ''}`, null, now.Format ?? ''));
    else if (was && !now)
      out.push(change(`${prefix || 'Barcode'}${many ? 'Format' : ''}`, was.Format ?? '', null));
    else if (was && now)
      for (const [key, value] of Object.entries(now))
        if (was[key] !== value)
          out.push(change(`${prefix}${key}`, was[key] || null, value || null));
  }
  return out;
}

/** `rgb(1,2,3)`, `rgb(1, 2, 3)` and `#010203` are the same colour. */
export function normalizeColor(value: string): string {
  const v = value.trim().toLowerCase().replace(/\s+/g, '');
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    const n = (i: number) => Number.parseInt(full.slice(i, i + 2), 16);
    return `rgb(${n(0)},${n(2)},${n(4)})`;
  }
  return v;
}

function colorChanges(a: PassJson | null, b: PassJson): ReleaseChange[] {
  return COLORS.flatMap(([key, label]) => {
    const was = typeof a?.[key] === 'string' ? (a[key] as string) : null;
    const now = typeof b[key] === 'string' ? (b[key] as string) : null;
    const same =
      was === now || (was !== null && now !== null && normalizeColor(was) === normalizeColor(now));
    return same ? [] : [change(label, was, now)];
  });
}

/** What changes between two versions of a pass: fields, images, barcode, colours and links. `from` null: no release yet. */
export function diffLists(
  from: {
    passJson: PassJson;
    assets: AssetEntry[];
    manifest?: unknown;
    strings?: StringsFiles;
  } | null,
  to: { passJson: PassJson; assets: AssetEntry[]; manifest?: unknown; strings?: StringsFiles },
): Diff {
  return {
    fields: [
      ...fieldChanges(from?.passJson ?? null, to.passJson),
      ...topChanges(from?.passJson ?? null, to.passJson),
    ],
    strings: stringsChanges(from?.strings, to.strings),
    images: imageChanges(from?.assets ?? null, to.assets),
    barcode: barcodeChanges(from?.passJson ?? null, to.passJson),
    colors: colorChanges(from?.passJson ?? null, to.passJson),
    links: linkChanges(from, to),
    other: otherChanges(from, to),
  };
}

export const MAX_ROWS = MAX_CHANGES;

/** The lists cut at 50 each, with the true count of rows left out. */
export function versionDiff(
  from: Parameters<typeof diffLists>[0],
  to: Parameters<typeof diffLists>[1],
): { diff: Diff; more: TemplateReleaseImpact['more'] } {
  const lists = diffLists(from, to);
  const keys = Object.keys(lists) as (keyof Diff)[];
  const cut = (k: keyof Diff) => lists[k].slice(0, MAX_CHANGES);
  const left = (k: keyof Diff) => Math.max(0, lists[k].length - MAX_CHANGES);
  return {
    diff: Object.fromEntries(keys.map((k) => [k, cut(k)])) as Diff,
    more: Object.fromEntries(keys.map((k) => [k, left(k)])) as TemplateReleaseImpact['more'],
  };
}
