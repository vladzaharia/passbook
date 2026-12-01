import type { Json } from '../contracts/common.ts';
import { getPointer, isPointer } from './pointer.ts';

export interface MappingEntry {
  from: string;
  transform?: { kind: string; options?: Record<string, Json> | undefined } | undefined;
  direction?: 'in' | 'out' | 'both' | undefined;
  master?: 'platform' | 'external' | undefined;
}

export interface MappingIssue {
  path: string;
  message: string;
}

export const KINDS = [
  'enum',
  'bool-status',
  'date',
  'constant',
  'trim',
  'upper',
  'lower',
  'join',
] as const;
/** Columns a `join` adds after `from`. */
export const JOIN_MAX_WITH = 3;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
export const DATE_INPUTS = ['auto', 'iso', 'epoch-s', 'epoch-ms', 'dmy', 'mdy', 'ymd'] as const;
const DATE_OUTPUTS = ['iso', 'date', 'epoch-s', 'epoch-ms'];

/** Structural checks only; the caller decides how to report them. */
export function mappingIssues(
  mapping: Record<string, MappingEntry> | null | undefined,
): MappingIssue[] {
  const issues: MappingIssue[] = [];
  if (!mapping) return issues;
  for (const [field, entry] of Object.entries(mapping)) {
    const path = `mapping.${field}`;
    if (!FIELD.test(field) || RESERVED.has(field)) {
      issues.push({ path, message: 'Invalid field name.' });
    }
    if ((entry.direction === 'both') !== (entry.master !== undefined)) {
      issues.push({
        path: `${path}.master`,
        message: 'Only a field that goes both ways has a master.',
      });
    }
    const kind = entry.transform?.kind;
    if (kind !== 'constant' && !isPointer(entry.from)) {
      issues.push({ path: `${path}.from`, message: 'Not a JSON pointer.' });
    }
    if (!kind) continue;
    if (!(KINDS as readonly string[]).includes(kind)) {
      issues.push({ path: `${path}.transform`, message: 'Unknown transform.' });
    }
    const o = entry.transform?.options ?? {};
    if (kind === 'enum' && !isRecord(o.map) && !isRecord(o.labels)) {
      issues.push({
        path: `${path}.transform`,
        message: 'enum needs options.map or options.labels.',
      });
    }
    if (kind === 'join') {
      const extra = o.with;
      if (
        !Array.isArray(extra) ||
        extra.length < 1 ||
        extra.length > JOIN_MAX_WITH ||
        !extra.every((p) => typeof p === 'string' && isPointer(p))
      ) {
        issues.push({ path: `${path}.transform`, message: 'join needs options.with pointers.' });
      }
      if (
        o.separator !== undefined &&
        (typeof o.separator !== 'string' || o.separator.length > 8)
      ) {
        issues.push({
          path: `${path}.transform`,
          message: 'join separator is text up to 8 characters.',
        });
      }
    }
    if (kind === 'constant' && !('value' in o)) {
      issues.push({ path: `${path}.transform`, message: 'constant needs options.value.' });
    }
    if (kind === 'date') {
      if (o.input !== undefined && !(DATE_INPUTS as readonly string[]).includes(String(o.input))) {
        issues.push({ path: `${path}.transform`, message: 'Unknown date input.' });
      }
      if (o.output !== undefined && !DATE_OUTPUTS.includes(String(o.output))) {
        issues.push({ path: `${path}.transform`, message: 'Unknown date output.' });
      }
    }
  }
  return issues;
}

const isRecord = (v: Json | undefined): v is Record<string, Json> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** `map` first (exact, then ignoring case), then a key or label of `labels` ignoring case. */
function enumValue(value: Json, o: Record<string, Json>): Json | undefined {
  const key = String(value);
  const fold = key.trim().toLowerCase();
  const map = isRecord(o.map) ? o.map : {};
  if (Object.hasOwn(map, key)) return map[key];
  const near = Object.keys(map).find((k) => k.trim().toLowerCase() === fold);
  if (near !== undefined) return map[near];
  const labels = isRecord(o.labels) ? o.labels : {};
  const hit = Object.entries(labels).find(
    ([k, label]) => k.toLowerCase() === fold || String(label).trim().toLowerCase() === fold,
  );
  return hit ? hit[0] : o.default;
}

/** `from` and each `with` pointer, blanks left out, joined by `separator` (a space by default). */
function joinValues(first: Json | undefined, o: Record<string, Json>, record: Json | undefined) {
  const extra = Array.isArray(o.with) ? o.with : [];
  const parts = [
    first,
    ...extra.map((p) => (typeof p === 'string' ? getPointer(record, p) : undefined)),
  ]
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .map((v) => String(v).trim())
    .filter((v) => v !== '');
  return parts.length ? parts.join(typeof o.separator === 'string' ? o.separator : ' ') : undefined;
}

export function truthy(value: Json): boolean {
  if (typeof value === 'string')
    return ['true', '1', 'yes', 'y', 'active'].includes(value.toLowerCase());
  return value === true || value === 1;
}

const PARTS = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/** UTC milliseconds for day-first, month-first or year-first text; null when not a real date. */
function parseParts(text: string, input: 'dmy' | 'mdy' | 'ymd'): number | null {
  const m = PARTS.exec(text.trim());
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [y, mo, d] = input === 'dmy' ? [c, b, a] : input === 'mdy' ? [c, a, b] : [a, b, c];
  if (String(input === 'ymd' ? m[1] : m[3]).length !== 4) return null;
  const [h, mi, s] = [Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)];
  if (h > 23 || mi > 59 || s > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(ms);
  return check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d
    ? ms
    : null;
}

function toMillis(value: Json, input: string): number | null {
  let ms: number;
  if (typeof value === 'number') {
    if (input === 'dmy' || input === 'mdy' || input === 'ymd') return null;
    ms = input === 'epoch-s' || (input === 'auto' && Math.abs(value) < 1e11) ? value * 1000 : value;
  } else if (typeof value === 'string') {
    if (input === 'dmy' || input === 'mdy' || input === 'ymd') return parseParts(value, input);
    ms =
      /^-?\d+$/.test(value) && input !== 'iso'
        ? (toMillis(Number(value), input) ?? Number.NaN)
        : Date.parse(value);
  } else {
    return null;
  }
  return Number.isFinite(ms) ? ms : null;
}

function formatDate(value: Json, o: Record<string, Json>): Json | undefined {
  const ms = toMillis(value, String(o.input ?? 'auto'));
  if (ms === null) return undefined;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return undefined;
  switch (o.output ?? 'iso') {
    case 'date':
      return date.toISOString().slice(0, 10);
    case 'epoch-ms':
      return ms;
    case 'epoch-s':
      return Math.floor(ms / 1000);
    default:
      // A written offset is the wall clock the pass shows; UTC would shift it.
      return kept(value, o) ?? date.toISOString();
  }
}

const OFFSET_ISO =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?([+-])(\d{2}):(\d{2})$/;
/** `options.keepOffset` (auto-map writes it): a real calendar time written with a non-zero offset stays as written. */
function kept(value: Json, o: Record<string, Json>): string | undefined {
  const input = o.input ?? 'auto';
  if (o.keepOffset !== true || typeof value !== 'string' || (input !== 'auto' && input !== 'iso'))
    return undefined;
  const text = value.trim();
  const m = OFFSET_ISO.exec(text);
  if (!m) return undefined;
  const [y, mo, d, h, mi, s, oh, om] = [1, 2, 3, 4, 5, 6, 8, 9].map((i) => Number(m[i] ?? 0));
  const at = new Date(Date.UTC(y ?? 0, (mo ?? 1) - 1, d ?? 0, h ?? 0, mi ?? 0, s ?? 0));
  const real =
    at.getUTCFullYear() === y &&
    at.getUTCMonth() === (mo ?? 1) - 1 &&
    at.getUTCDate() === d &&
    (h ?? 0) < 24 &&
    (mi ?? 0) < 60 &&
    (s ?? 0) < 60 &&
    (oh ?? 0) < 24 &&
    (om ?? 0) < 60;
  return real && (oh !== 0 || om !== 0) ? text : undefined;
}

/** `record` is the whole source record; only `join` reads it. */
export function transform(
  value: Json | undefined,
  entry: MappingEntry,
  record?: Json,
): Json | undefined {
  const t = entry.transform;
  const o = t?.options ?? {};
  if (t?.kind === 'constant') return o.value;
  if (t?.kind === 'join') return joinValues(value, o, record);
  if (value === undefined || value === null) return undefined;
  switch (t?.kind) {
    case 'enum':
      return enumValue(value, o);
    case 'bool-status':
      return truthy(value) ? (o.true ?? 'active') : (o.false ?? 'inactive');
    case 'date':
      return formatDate(value, o);
    case 'trim':
      return typeof value === 'string' ? value.trim() : value;
    case 'upper':
      return typeof value === 'string' ? value.toUpperCase() : value;
    case 'lower':
      return typeof value === 'string' ? value.toLowerCase() : value;
    default:
      return value;
  }
}

/** Template input <- source field. Without a mapping the record passes through unchanged. */
export function applyMapping(
  mapping: Record<string, MappingEntry> | null,
  record: Record<string, Json>,
): Record<string, Json> {
  if (!mapping) return { ...record };
  const out: Record<string, Json> = {};
  for (const [field, entry] of Object.entries(mapping)) {
    if (RESERVED.has(field)) continue;
    const value = transform(getPointer(record, entry.from), entry, record);
    if (value !== undefined && value !== null) out[field] = value;
  }
  return out;
}
