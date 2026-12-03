import { PASS_STYLES } from '../types.ts';
import { FIELD_GROUPS } from './constants.ts';
import { isObject, type ValidationContext } from './util.ts';
import type { ValidatableAsset } from './validate-images.ts';

type Field = Record<string, unknown>;

/** Every field of every style dictionary with its group and path. */
function eachField(ctx: ValidationContext): { field: Field; group: string; path: string }[] {
  const out: { field: Field; group: string; path: string }[] = [];
  for (const style of PASS_STYLES) {
    const dict = ctx.pass[style];
    if (!isObject(dict)) continue;
    for (const group of FIELD_GROUPS) {
      const list = dict[group];
      if (!Array.isArray(list)) continue;
      list.forEach((field, i) => {
        if (isObject(field)) out.push({ field, group, path: `${style}.${group}[${i}]` });
      });
    }
  }
  return out;
}

const RGB = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;
function luminance(value: unknown): number | undefined {
  const m = typeof value === 'string' ? RGB.exec(value) : null;
  if (!m) return undefined;
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [m[1], m[2], m[3]].map((n) => lin(Number(n))) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Minimum contrast against the background: text 4.5:1, labels 3:1 (WCAG AA). */
export const CONTRAST_MIN = { text: 4.5, label: 3 } as const;

/** WCAG contrast of two `rgb(r, g, b)` colors; undefined when either is not one. */
export function contrastRatio(a: string | undefined, b: string | undefined): number | undefined {
  const la = luminance(a);
  const lb = luminance(b);
  return la === undefined || lb === undefined ? undefined : ratio(la, lb);
}

/** One decimal, rounded down: a failing 4.46 must not print as 4.5. */
export const shownRatio = (value: number): string => (Math.floor(value * 10) / 10).toFixed(1);

/** Foreground 4.5:1 and labels 3:1 on the background; image-backed passes get a reminder. */
function checkContrast(ctx: ValidationContext, assets: ValidatableAsset[]): void {
  const bg = luminance(ctx.pass.backgroundColor);
  const fg = luminance(ctx.pass.foregroundColor);
  const label = luminance(ctx.pass.labelColor);
  if (bg !== undefined && fg !== undefined && ratio(bg, fg) < CONTRAST_MIN.text)
    ctx.warn(
      'COLOR_CONTRAST',
      `Text contrast is ${shownRatio(ratio(bg, fg))}:1; use at least ${CONTRAST_MIN.text}:1.`,
      'foregroundColor',
      { name: 'Text', ratio: shownRatio(ratio(bg, fg)), min: String(CONTRAST_MIN.text) },
    );
  if (bg !== undefined && label !== undefined && ratio(bg, label) < CONTRAST_MIN.label)
    ctx.warn(
      'COLOR_CONTRAST',
      `Label contrast is ${shownRatio(ratio(bg, label))}:1; use at least ${CONTRAST_MIN.label}:1.`,
      'labelColor',
      { name: 'Label', ratio: shownRatio(ratio(bg, label)), min: String(CONTRAST_MIN.label) },
    );
  if (assets.some((a) => /^(?:[^/]+\.lproj\/)?(background|artwork)(@[23]x)?\.png$/.test(a.name)))
    (ctx.info ?? ctx.warn)(
      'COLOR_CONTRAST',
      'Text sits on an image: check that every field reads.',
      'backgroundColor',
    );
}

/** Characters Wallet fits on one line, per row. Formatted values (dates, numbers) are skipped. */
const FRONT_LIMITS: Record<string, number> = {
  headerFields: 12,
  primaryFields: 20,
  secondaryFields: 22,
  auxiliaryFields: 22,
};
const FORMATTED = ['dateStyle', 'timeStyle', 'numberStyle', 'currencyCode'];

function checkLengths(ctx: ValidationContext): void {
  for (const { field, group, path } of eachField(ctx)) {
    const limit = FRONT_LIMITS[group];
    if (!limit || FORMATTED.some((k) => k in field) || typeof field.value !== 'string') continue;
    if (field.value.length > limit)
      ctx.warn(
        'FIELD_LENGTH',
        `${String(field.label ?? field.key)} has ${field.value.length} characters; about ${limit} fit.`,
        `${path}.value`,
        {
          name: String(field.label ?? field.key),
          length: String(field.value.length),
          limit: String(limit),
        },
      );
  }
}

const PLACEHOLDER_HOST = /(^|\.)(example\.(com|org|net)|localhost)$|\.(test|localhost)$/i;
const SERVER_KEYS = new Set(['webServiceURL', 'authenticationToken']);

/** example.com, localhost and test TLDs in any link the holder can open. */
function checkPlaceholderUrls(ctx: ValidationContext): void {
  const walk = (value: unknown, path: string): void => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(/https?:\/\/([^/\s"'<>:]+)/gi))
        if (match[1] && PLACEHOLDER_HOST.test(match[1]))
          ctx.warn('PLACEHOLDER_URL', `${match[1]} is a placeholder address.`, path, {
            name: String(match[1]),
          });
    } else if (Array.isArray(value)) {
      for (const [i, v] of value.entries()) walk(v, `${path}[${i}]`);
    } else if (isObject(value))
      for (const [k, v] of Object.entries(value))
        if (!SERVER_KEYS.has(k)) walk(v, path ? `${path}.${k}` : k);
  };
  walk(ctx.pass, '');
}

const CONTACT = /(https?:\/\/|mailto:|tel:|@[\w-]+\.\w|\+?\d[\d\s().-]{6,}\d)/i;

function checkBackContact(ctx: ValidationContext): void {
  const back = eachField(ctx).filter((f) => f.group === 'backFields');
  const reachable = back.some(({ field }) =>
    [field.value, field.attributedValue].some((v) => typeof v === 'string' && CONTACT.test(v)),
  );
  if (!reachable)
    ctx.warn('BACK_CONTACT', 'Add a phone, email or link on the back so holders can get help.');
}

const MESSAGE_KEY = 'message';
const MESSAGE_POSTER_KEY = 'message-poster';
const FREE_TEXT = /note|message|terms|details|description|about|info/i;

function checkChangeMessages(ctx: ValidationContext): void {
  const fields = eachField(ctx);
  const broadcast = fields.find((f) => f.field.key === MESSAGE_KEY)?.field;
  for (const { field, path } of fields) {
    if (typeof field.changeMessage !== 'string' || !field.changeMessage.includes('%@')) continue;
    // The messaging field exists to show the whole text.
    if (field.key === MESSAGE_KEY) continue;
    // The poster layout's own copy of that field: exempt only while it matches the original.
    if (
      field.key === MESSAGE_POSTER_KEY &&
      broadcast?.value === field.value &&
      broadcast?.changeMessage === field.changeMessage
    )
      continue;
    const name = `${String(field.key ?? '')} ${String(field.label ?? '')}`;
    const long = typeof field.value === 'string' && field.value.length > 40;
    if (FREE_TEXT.test(name) || long)
      ctx.warn(
        'CHANGE_MESSAGE_FREE_TEXT',
        'A change message on free text repeats the whole text on the lock screen.',
        `${path}.changeMessage`,
      );
  }
}

function checkPlatformName(ctx: ValidationContext): void {
  for (const key of ['logoText', 'eventLogoText', 'description'] as const) {
    const value = ctx.pass[key];
    if (typeof value === 'string' && /\bwallet\b/i.test(value))
      ctx.warn('LOGO_TEXT_PLATFORM', `${key} names the platform; use the organization.`, key, {
        name: key,
      });
  }
}

const KB = 1024;
function checkSizes(ctx: ValidationContext, assets: ValidatableAsset[]): void {
  let total = new TextEncoder().encode(JSON.stringify(ctx.pass)).length;
  for (const a of assets) {
    if (a.size === undefined) continue;
    total += a.size;
    if (/\.png$/.test(a.name) && a.size > 200 * KB)
      ctx.warn(
        'IMAGE_BYTES',
        `${a.name} is ${Math.round(a.size / KB)} KB; keep images under 200 KB.`,
        a.name,
        { name: a.name, size: String(Math.round(a.size / KB)) },
      );
  }
  if (assets.some((a) => a.size !== undefined) && total > 400 * KB)
    ctx.warn(
      'PASS_SIZE',
      `The pass is ${Math.round(total / KB)} KB; keep it under 400 KB.`,
      undefined,
      { size: String(Math.round(total / KB)) },
    );
}

const PLACE_KEYS = /venue|airport|departure|arrival|location/i;
/** Midnight UTC with no time shown is a calendar date, the one honest use of Z with ignoresTimeZone. */
const isCalendarDate = (field: Record<string, unknown>, value: string) =>
  field.timeStyle === 'PKDateStyleNone' && /T00:00(?::00(?:\.0+)?)?Z$/.test(value);
function checkLocalTime(ctx: ValidationContext): void {
  const semantics = isObject(ctx.pass.semantics) ? Object.keys(ctx.pass.semantics) : [];
  const located =
    (Array.isArray(ctx.pass.locations) && ctx.pass.locations.length > 0) ||
    semantics.some((k) => PLACE_KEYS.test(k));
  for (const { field, path } of eachField(ctx)) {
    const dated = 'dateStyle' in field || 'timeStyle' in field;
    if (!dated || typeof field.value !== 'string' || !/Z$/.test(field.value)) continue;
    if (field.ignoresTimeZone) {
      if (isCalendarDate(field, field.value)) continue;
      // Wallet shows the written wall clock, so a UTC value reads as the UTC day and time.
      const report = field.timeStyle === 'PKDateStyleNone' ? ctx.warn : ctx.error;
      report(
        'LOCAL_TIME',
        'This time has no local offset, so holders see the wrong hour. Write it with the local offset or set a time zone.',
        `${path}.value`,
      );
    } else if (located)
      ctx.warn(
        'LOCAL_TIME',
        'This time has no local offset, so holders may see the wrong hour. Use the local offset and ignoresTimeZone.',
        `${path}.value`,
      );
  }
}

const LINEAR = new Set([
  'PKBarcodeFormatCode128',
  'PKBarcodeFormatCode39',
  'PKBarcodeFormatCodabar',
  'PKBarcodeFormatEAN13',
  'PKBarcodeFormatI2of5',
]);
function checkPosterBarcode(ctx: ValidationContext): void {
  if (!ctx.styles.has('PET') && !ctx.styles.has('posterGeneric')) return;
  const codes = Array.isArray(ctx.pass.barcodes) ? ctx.pass.barcodes : [];
  if (codes.some((b) => isObject(b) && LINEAR.has(String(b.format))))
    (ctx.info ?? ctx.warn)(
      'POSTER_LINEAR_BARCODE',
      'Poster passes show a linear barcode small; a QR or Aztec code scans faster.',
      'barcodes',
    );
}

/** Codes this file reports; structural fixtures that predate the lint filter them out. */
export const HIG_CODES: ReadonlySet<string> = new Set([
  'COLOR_CONTRAST',
  'FIELD_LENGTH',
  'PLACEHOLDER_URL',
  'BACK_CONTACT',
  'CHANGE_MESSAGE_FREE_TEXT',
  'LOGO_TEXT_PLATFORM',
  'PASS_SIZE',
  'IMAGE_BYTES',
  'LOCAL_TIME',
  'POSTER_LINEAR_BARCODE',
]);

/** Human Interface Guidelines checks: warnings, plus info for advice that needs no action. */
export function validateHig(ctx: ValidationContext, assets: ValidatableAsset[]): void {
  checkContrast(ctx, assets);
  checkLengths(ctx);
  checkPlaceholderUrls(ctx);
  checkBackContact(ctx);
  checkChangeMessages(ctx);
  checkPlatformName(ctx);
  checkSizes(ctx, assets);
  checkLocalTime(ctx);
  checkPosterBarcode(ctx);
}
