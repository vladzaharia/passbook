// Writes src/generated/print-designs.ts: every print design (with `extends` applied), motif and part,
// validated by the schema and `checkDesign`, plus the id table `check-print-ids.ts` locks. Run via
// `npm run gen`; CI fails when the output drifts. A design is a folder; there is no hand-edited index.
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { z } from 'zod';
import {
  type BaselinePart,
  BaselinePartSchema,
  checkBaselinePart,
  expandBaselineParts,
} from '../src/passkit/print/baseline-parts.ts';
import { baselineKeepIssues } from '../src/passkit/print/blocks/baseline-fit.ts';
import { checkDesign } from '../src/passkit/print/check.ts';
import { facesOf } from '../src/passkit/print/frames.ts';
import { resolveDesigns } from '../src/passkit/print/resolve.ts';
import {
  type PrintDesign,
  PrintDesignSchema,
  type PrintMotif,
  PrintMotifSchema,
  type PrintPart,
  PrintPartSchema,
} from '../src/passkit/print/schema.ts';

const root = resolve(import.meta.dirname, '..');
const OUT = 'src/generated/print-designs.ts';

export interface PrintRoots {
  /** Globs relative to the repo root; a design file sits in a folder named after its id. */
  designs: readonly string[];
  motifs: readonly string[];
  parts: readonly string[];
  /** Baseline parts (03 3.7): block lists a frame's `baselineFrom` names; resolved here, never emitted. */
  baselines: readonly string[];
}

export const ROOTS: PrintRoots = {
  designs: ['src/passkit/print/designs/*/design.json', 'templates/*/print-designs/*/design.json'],
  motifs: ['src/passkit/print/motifs/*.json'],
  parts: ['src/passkit/print/parts/*.json'],
  baselines: ['src/passkit/print/parts/baseline-*.json'],
};

export const FIXTURE_ROOTS: PrintRoots = {
  designs: ['src/passkit/print/fixtures/designs/*/design.json'],
  motifs: ROOTS.motifs,
  parts: ['src/passkit/print/fixtures/parts/*.json'],
  baselines: ['src/passkit/print/fixtures/parts/baseline-*.json'],
};

/** Layout parts and baseline parts share a folder; the `baseline-` prefix says which a file is. */
const isBaseline = (file: string) => basename(file).startsWith('baseline-');

/** Ids that stay valid forever: each design with its aliases and every slot id or slot alias it has used. */
export interface PrintIds {
  designs: Record<string, { aliases: string[]; slots: string[] }>;
  motifs: string[];
}

function load<S extends z.ZodType>(
  base: string,
  globs: readonly string[],
  schema: S,
  errors: string[],
  keep: (file: string) => boolean = () => true,
) {
  const files = globs
    .flatMap((g) => globSync(g, { cwd: base }))
    .filter(keep)
    .sort();
  const out: { file: string; value: z.output<S> }[] = [];
  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(resolve(base, file), 'utf8'));
    } catch (e) {
      errors.push(`${file}: ${(e as Error).message}`);
      continue;
    }
    const parsed = schema.safeParse(raw);
    if (parsed.success) out.push({ file, value: parsed.data });
    else
      for (const i of parsed.error.issues) errors.push(`${file}: ${i.path.join('.')} ${i.message}`);
  }
  return out;
}

/** One namespace per registry: an id or alias may name one thing only. */
function claim(
  seen: Map<string, string>,
  names: readonly string[],
  owner: string,
  errors: string[],
) {
  for (const name of names) {
    const prior = seen.get(name);
    if (prior) errors.push(`${owner}: ${name} is already used by ${prior}`);
    else seen.set(name, owner);
  }
}

const sorted = <T extends { id: string }>(xs: T[]) =>
  xs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

function idsOf(
  designs: readonly PrintDesign[],
  parts: ReadonlyMap<string, PrintPart>,
  motifs: readonly PrintMotif[],
): PrintIds {
  const out: PrintIds = { designs: {}, motifs: motifs.flatMap((m) => [m.id, ...m.aliases]).sort() };
  for (const d of designs) {
    const slots = new Set<string>();
    for (const { frame } of facesOf(d)) {
      const all = [
        ...(frame.slots ?? []),
        ...(frame.parts ?? []).flatMap((u) => parts.get(u.part)?.slots ?? []),
      ];
      for (const s of all) for (const id of [s.id, ...(s.aliases ?? [])]) slots.add(id);
    }
    out.designs[d.id] = { aliases: [...d.aliases].sort(), slots: [...slots].sort() };
  }
  return out;
}

export interface PrintRegistry {
  designs: PrintDesign[];
  motifs: PrintMotif[];
  parts: PrintPart[];
  ids: PrintIds;
}

/** Loads, resolves and checks every root; throws one error listing every problem. */
export function collectPrintDesigns(roots: PrintRoots = ROOTS, base = root): PrintRegistry {
  const errors: string[] = [];
  const motifs = sorted(load(base, roots.motifs, PrintMotifSchema, errors).map((m) => m.value));
  const parts = sorted(
    load(base, roots.parts, PrintPartSchema, errors, (f) => !isBaseline(f)).map((p) => p.value),
  );
  const baselines = new Map<string, BaselinePart>();
  for (const { file, value } of load(base, roots.baselines, BaselinePartSchema, errors)) {
    if (basename(file) !== `${value.id}.json`)
      errors.push(`${file}: the file must be named ${value.id}.json`);
    if (baselines.has(value.id)) errors.push(`${file}: baseline part ${value.id} is already used`);
    baselines.set(value.id, value);
    for (const why of checkBaselinePart(value)) errors.push(`${file}: ${why}`);
  }
  const raw = load(base, roots.designs, PrintDesignSchema, errors);
  const motifNames = new Map<string, string>();
  for (const m of motifs) claim(motifNames, [m.id, ...m.aliases], `motif ${m.id}`, errors);
  const partNames = new Map<string, string>();
  for (const p of parts) claim(partNames, [p.id, ...p.aliases], `part ${p.id}`, errors);
  const designNames = new Map<string, string>();
  for (const { file, value } of raw) {
    if (basename(dirname(file)) !== value.id)
      errors.push(`${file}: the folder must be named ${value.id}`);
    claim(designNames, [value.id, ...value.aliases], `design ${value.id}`, errors);
  }
  const ids = new Set(raw.map((d) => d.value.id));
  for (const { value } of raw)
    for (const offer of value.offers ?? [])
      if (!ids.has(offer)) errors.push(`design ${value.id}: offers unknown design ${offer}`);
  const resolved = resolveDesigns(raw.map((d) => d.value));
  for (const i of resolved.issues) errors.push(`${i.at}: ${i.code} ${i.detail}`);
  const partMap = new Map(parts.flatMap((p) => [p.id, ...p.aliases].map((n) => [n, p] as const)));
  const motifData = new Map(
    motifs.flatMap((m) => [m.id, ...m.aliases].map((n) => [n, m] as const)),
  );
  const ctx = { motifs: new Set(motifNames.keys()), parts: partMap, motifData, registered: true };
  const designs = sorted(
    resolved.designs.map((d) => expandBaselineParts(d, baselines, partMap, errors)),
  );
  for (const d of designs)
    for (const i of checkDesign(d, ctx)) {
      if (i.severity === 'warning') console.warn(`print design ${d.id}: ${i.code} ${i.detail}`);
      else errors.push(`${i.at}: ${i.code} ${i.detail}`);
    }
  for (const d of designs) errors.push(...baselineKeepIssues(d, partMap));
  if (errors.length > 0)
    throw new Error(`Print designs:\n${errors.map((e) => `  ${e}`).join('\n')}`);
  return { designs, motifs, parts, ids: idsOf(designs, partMap, motifs) };
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

export function buildPrintDesigns(roots: PrintRoots = ROOTS, base = root): string {
  const r = collectPrintDesigns(roots, base);
  return [
    '// Generated by tools/gen-print-designs.ts. Do not edit; run `npm run gen`.',
    "import type { PrintDesign, PrintMotif, PrintPart } from '../passkit/print/schema.ts';",
    '',
    '/** `marker` rides along with whatever is used, so a chunk that bundles the registry is found by text (`tools/check-bundle.ts`). */',
    'const REGISTRY: {',
    '  marker: string;',
    '  designs: readonly PrintDesign[];',
    '  motifs: readonly PrintMotif[];',
    '  parts: readonly PrintPart[];',
    '} = {',
    "  marker: 'print-designs:registry',",
    `  designs: ${json(r.designs).replaceAll('\n', '\n  ')},`,
    `  motifs: ${json(r.motifs).replaceAll('\n', '\n  ')},`,
    `  parts: ${json(r.parts).replaceAll('\n', '\n  ')},`,
    '};',
    '',
    'export const PRINT_DESIGNS = REGISTRY.designs;',
    'export const PRINT_MOTIFS = REGISTRY.motifs;',
    'export const PRINT_PARTS = REGISTRY.parts;',
    '',
    '/** Read by tools/check-print-ids.ts from the base ref: one line. */',
    `export const PRINT_IDS = ${JSON.stringify(r.ids)};`,
    '',
  ].join('\n');
}

if (import.meta.main) {
  writeFileSync(resolve(root, OUT), buildPrintDesigns());
  console.log(`${OUT} written`);
}
