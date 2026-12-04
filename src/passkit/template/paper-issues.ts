/** Static checks for the `paper` block (see paper.ts). */
import type { z } from 'zod';
import { keepNoFit } from '../../shared/copy/issues-paper.ts';
import { passFieldKeys } from '../print/blocks/bind.ts';
import type { PaletteSource } from '../print/palette.ts';
import type { PrintNeed } from '../print/roles.ts';
import type { PrintDesign } from '../print/schema.ts';
import type { Expr, PassJson, TemplateManifest, ValidationIssue } from '../types.ts';
import { styleOf } from '../wallets/view-fields.ts';
import { checkExpr, exprReferences, recodingFilter } from './expr.ts';
import { designIssues } from './paper-design-issues.ts';
import { MAX_PAPER_BYTES, parseExtras } from './paper-extras.ts';
import { paperColors, paperInk } from './paper-ink.ts';
import { kindOf } from './paper-kinds.ts';
import { MAX_PAPER_FIELDS, PAPER_KINDS, PaperManifestSchema } from './paper-schema.ts';
import {
  PAPER_SHEETS,
  PAPER_SIZES,
  sheetApplies,
  sheetFits,
  supportsCode128,
} from './paper-sizes.ts';

const dotted = (path: readonly PropertyKey[]) => ['paper', ...path.map(String)].join('.');

function shapeIssues(error: z.ZodError): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const raw of error.issues) {
    let path = dotted(raw.path);
    let code = 'PAPER_SHAPE';
    let message = 'This is not a valid paper block.';
    if (raw.code === 'unrecognized_keys') {
      path = `${path}.${raw.keys[0]}`;
      code = 'PAPER_UNKNOWN_KEY';
      message = `Unknown key "${raw.keys[0]}".`;
    } else if (raw.path.length === 1 && raw.path[0] === 'schema') {
      code = 'PAPER_VERSION';
      message = 'paper.schema must be 1.';
    } else if (raw.path[0] === 'size') {
      code = 'PAPER_SIZE';
      message = `size is one of ${PAPER_SIZES.join(', ')}.`;
    } else if (raw.path[0] === 'sheet') {
      code = 'PAPER_SHEET';
      message = `sheet is one of ${PAPER_SHEETS.join(', ')}.`;
    } else if (raw.path[0] === 'barcode') {
      code = 'PAPER_BARCODE';
      message = 'barcode is qr or code128.';
    } else if (raw.path[0] === 'kind') {
      code = 'PAPER_KIND';
      message = `kind is one of ${PAPER_KINDS.join(', ')}.`;
    } else if (raw.path[0] === 'ink') {
      code = 'PAPER_INK';
      message = 'ink is colour or mono.';
    } else if (raw.path[0] === 'fields') {
      code = 'PAPER_FIELD';
      message = `fields is a list of up to ${MAX_PAPER_FIELDS} field keys.`;
    }
    if (seen.has(`${code}|${path}`)) continue;
    seen.add(`${code}|${path}`);
    out.push({ severity: 'error', code, message, path });
  }
  return out;
}

/**
 * The template declares its `scan.lookup` value public (a plate, on the windscreen anyway): paper may
 * print it. Never set it for an order number, member id or anything else a holder keeps private.
 */
export const lookupIsPublic = (manifest: Pick<TemplateManifest, 'scan'>): boolean =>
  (manifest.scan as { lookup?: { public?: unknown } } | undefined)?.lookup?.public === true;

const keyOf = (ref: string) => ref.split('.').at(-1) ?? ref;

const EXTRA_CODES = {
  design: ['PAPER_DESIGN', 'design is a print design id.'],
  faces: ['PAPER_FACES', 'faces is both or front.'],
  punch: ['PAPER_PUNCH', 'punch is true or false.'],
  palette: ['PAPER_COLOR', 'palette is pass, brand or three #rrggbb colours.'],
  art: ['PAPER_ART', 'art names a front and back image.'],
  logo: ['PAPER_SHAPE', 'logo is show or hide.'],
  add: ['PAPER_ADD', 'add is true or false.'],
  custom: ['PAPER_SLOT', 'custom holds up to 16 slot edits and design options.'],
  back: ['PAPER_BACK', 'back is up to 6 blocks of text or up to 6 fields.'],
  blocks: ['PAPER_BLOCK', 'blocks is up to 8 blocks per region and 24 in all.'],
} as const;

/** Static checks for `manifest.paper`. An absent block has no issues. */
export function paperManifestIssues(
  manifest: TemplateManifest,
  options: {
    passJson?: unknown;
    /** The designs the manifest can name: required when the manifest has a print block. */
    designs?: readonly PrintDesign[];
    has?: readonly PrintNeed[];
    images?: readonly string[];
    orgSite?: string | null;
  } = {},
): ValidationIssue[] {
  const raw: unknown = (manifest as { paper?: unknown }).paper;
  if (raw === undefined) return [];
  const parsed = PaperManifestSchema.safeParse(raw);
  if (!parsed.success) return shapeIssues(parsed.error);
  const designs = options.designs;
  if (!designs) throw new Error('paperManifestIssues needs the print designs');

  const issues: ValidationIssue[] = [];
  const add =
    (severity: ValidationIssue['severity']) =>
    (code: string, message: string, path: string, params?: ValidationIssue['params']) =>
      issues.push({ severity, code, message, path, ...(params ? { params } : {}) });
  const error = add('error');
  const warn = add('warning');
  const paper = parsed.data;
  const extra = parseExtras(paper);
  if (JSON.stringify(raw).length > MAX_PAPER_BYTES)
    error('PAPER_TOO_LARGE', 'The paper block is over 16 KB.', 'paper');
  for (const { key, reserved } of extra.bad) {
    const [code, message] = EXTRA_CODES[key];
    if (reserved) error('PAPER_KEY', 'A reserved key is not allowed.', `paper.${key}`);
    else error(code, message, `paper.${key}`);
  }
  for (const { id, region, path, keep } of extra.skipped)
    if (keep)
      error('PAPER_BLOCK_KEEP', keepNoFit(id), path, {
        name: id,
        region,
      });
    else warn('PAPER_BLOCK', `Block ${id} cannot print.`, path, { name: id, region });
  const properties = (manifest.inputs?.properties ?? {}) as Record<string, unknown>;
  const lookups = new Set(Object.keys(manifest.lookups ?? {}));
  const lookupInput = (manifest as { scan?: { lookup?: { input?: unknown } } }).scan?.lookup?.input;
  const publicLookup = lookupIsPublic(manifest);

  const checkExprAt = (value: Expr, path: string) => {
    const problem = checkExpr(value);
    if (problem) {
      error('PAPER_EXPR', problem, path);
      return;
    }
    if (recodingFilter(value)) {
      error('PAPER_EXPR', 'A printed expression cannot use the url or html filter.', path);
      return;
    }
    if (typeof value === 'string' && /\bpass\.scanCode\b/.test(value))
      error('PAPER_SCAN_CODE', 'The scan code is never printed.', path);
    const refs = exprReferences(value);
    for (const name of refs.inputs) {
      if (name === lookupInput && !publicLookup)
        error('PAPER_LOOKUP_FIELD', 'The scan lookup value is never printed.', path);
      else if (!Object.hasOwn(properties, name))
        warn('PAPER_INPUT', `Unknown input "${name}".`, path, { name });
    }
    for (const name of refs.lookups)
      if (!lookups.has(name)) error('PAPER_LOOKUP', `Unknown lookup table "${name}".`, path);
  };
  if (paper.terms !== undefined) checkExprAt(paper.terms, 'paper.terms');
  if (paper.bring !== undefined) checkExprAt(paper.bring, 'paper.bring');

  const known = passFieldKeys(options.passJson);
  const bindings = Array.isArray(manifest.bindings) ? manifest.bindings : [];
  const pass = (options.passJson ?? {}) as PassJson;
  const doorValues = new Set(
    [
      pass.serialNumber,
      ...[...(pass.barcodes ?? []), ...(pass.barcode ? [pass.barcode] : [])].flatMap((b) => [
        b.message,
        b.altText,
      ]),
    ].filter((v): v is string => typeof v === 'string' && v !== ''),
  );
  const exprCarries = (value: Expr): 'scan' | 'lookup' | undefined => {
    if (typeof value === 'string' && /\bpass\.scanCode\b/.test(value)) return 'scan';
    if (
      !publicLookup &&
      typeof lookupInput === 'string' &&
      exprReferences(value).inputs.includes(lookupInput)
    )
      return 'lookup';
    return undefined;
  };
  /** What a field's binding or its stored value shows of a door credential. */
  const fieldCarries = (key: string): 'scan' | 'lookup' | 'barcode' | undefined => {
    for (const b of bindings) {
      const to = b.to as { field?: unknown };
      const targets = Array.isArray(to?.field) ? to.field : [to?.field];
      if (!targets.includes(key) || b.value === undefined) continue;
      const carries = exprCarries(b.value);
      if (carries) return carries;
    }
    for (const dict of Object.values(pass as Record<string, unknown>))
      if (dict && typeof dict === 'object' && !Array.isArray(dict))
        for (const list of Object.values(dict as Record<string, unknown>))
          if (Array.isArray(list))
            for (const f of list as { key?: unknown; value?: unknown }[])
              if (f?.key === key && typeof f.value === 'string' && doorValues.has(f.value))
                return 'barcode';
    return undefined;
  };
  for (const [i, ref] of (paper.fields ?? []).entries()) {
    const path = `paper.fields.${i}`;
    const key = keyOf(ref);
    if (known.size > 0 && !known.has(key))
      warn('PAPER_FIELD', `No field with key "${key}".`, path, { name: key });
    const carries = fieldCarries(key);
    if (carries === 'scan') error('PAPER_SCAN_CODE', 'This field carries the scan code.', path);
    else if (carries === 'lookup')
      error('PAPER_LOOKUP_FIELD', 'This field carries the scan lookup value.', path);
  }
  // A card, strip, permit or coupon draws no extra fields; the kind is the declared one or the derived one.
  const kind =
    paper.kind ??
    kindOf(manifest, options.passJson ? styleOf(options.passJson as PassJson) : undefined, {});
  if (paper.fields?.length && (sheetApplies(paper.size) || kind === 'permit' || kind === 'coupon'))
    warn('PAPER_FIELD_UNDRAWN', 'Extra fields are not printed on this layout.', 'paper.fields');
  if (paper.barcode === 'code128' && !supportsCode128(paper.size))
    error('PAPER_BARCODE', 'Code 128 does not fit this size. Use QR.', 'paper.barcode');
  if (paper.sheet && sheetApplies(paper.size) && !sheetFits(paper.size, paper.sheet))
    warn('PAPER_SHEET', 'This size is wider than that sheet; it prints on Letter.', 'paper.sheet');
  if (paper.sheet && !sheetApplies(paper.size))
    warn('PAPER_SHEET', 'sheet applies to card and strip sizes only.', 'paper.sheet');
  if (paper.ink !== 'mono' && options.passJson && !paperInk(options.passJson as PassJson).colour)
    warn(
      'PAPER_CONTRAST',
      'The pass colours are too light for black and white. It prints in black and white.',
      'paper.ink',
    );
  designIssues({
    size: paper.size,
    kind,
    ...(paper.holder === undefined ? {} : { holder: paper.holder }),
    extras: extra.value,
    designs,
    ...(options.has ? { has: options.has } : {}),
    ...(options.images ? { images: options.images } : {}),
    ...(options.orgSite === undefined ? {} : { orgSite: options.orgSite }),
    ...(options.passJson
      ? {
          colours: {
            pass: paperColors(options.passJson as PassJson),
            ...(paper.palette && typeof paper.palette === 'object'
              ? { custom: paper.palette as PaletteSource['custom'] }
              : {}),
          },
        }
      : {}),
    error,
    warn,
    checkExprAt,
    fieldCarries,
    exprCarries,
    ...(known.size > 0 ? { knownFields: known } : {}),
    printedFields: paper.fields?.length ?? 0,
  });
  return issues;
}
