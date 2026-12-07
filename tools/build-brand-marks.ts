// Part of `npm run gen`: reads the designer's brand mark manifest from assets/brands into
// - src/generated/brand-marks.ts: BRAND_MARKS (by id; TrueTag's pair is its own `tag` entry), BRAND_IDS.
// - src/generated/brand-marks/wallet-nodes.ts: the marks pass art draws, as shape nodes (brand-marks-wallet.ts).
// - src/generated/brand-marks.css: --brand-<id>-f1..f3, -fa, -pill per theme, and [data-brand] hooks that
//   set the --f1..--fa the marks paint with. Dark follows data-theme, else the system scheme.
// A redrawn mark is a data-only change: copy the new brands.json (and svg/), run `npm run gen`.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readPill, withPill } from './brand-marks-pill.ts';
import { walletNodesFile } from './brand-marks-wallet.ts';
import { assertColour, assertSafeSvg } from './svg-guard.ts';

interface Foil {
  light: string[];
  dark: string[];
  accent: { light: string; dark: string };
}
interface PaintTheme {
  f: string[];
  l: string;
  o: string;
  a: string;
  ink: string;
}
interface Pair {
  id: string;
  name: string;
  tierName?: string;
  ticketFace?: string;
  mark: string;
  markMono: string;
  markSmall: string;
  ticket: string;
  ticketMono: string;
}
interface Source {
  id: string;
  name: string;
  kind: 'mechanism' | 'surface' | 'buddy';
  placeholder: boolean;
  foil: Foil;
  mark: string | null;
  markMono: string | null;
  markSmall: string | null;
  ticket: string | null;
  ticketMono: string | null;
  pair?: Pair;
  modes?: Record<string, ModeSource>;
  paint?: { light: PaintTheme; dark: PaintTheme };
  code?: { digitDefault: { light: string; dark: string } };
}
interface Theme {
  stops: string[];
  accent: string;
  pillBg: string;
}
interface FoilSource {
  pill: { light: string; dark: string };
  brands: Record<string, { light: Omit<Theme, 'pillBg'>; dark: Omit<Theme, 'pillBg'> }>;
}
interface ModeSource {
  label: string;
  pill: string;
  mark: string;
  mono: string;
}
export interface ModeMark {
  id: string;
  brand: string;
  mode: string;
  name: string;
  mark: string;
  mono: string;
}
export interface BrandMarks {
  marks: Record<string, ReturnType<typeof entry>>;
  /** A brand's mode icons (Greenlight: badge, remote, pin), one entry each, id `<brand>-<mode>`. */
  modes: Record<string, ModeMark>;
  /** css declarations per theme: the PassBook master foil and the pass-code digit colour default. */
  tokens: Record<'light' | 'dark', string[]>;
  /** id -> [light, dark] foil entries for the css. */
  foils: Record<string, { light: Theme; dark: Theme; tagFace?: string; paint?: Source['paint'] }>;
  /** The pass-code digit colour default per theme (brands.json quadcode `digitDefault`). */
  digit: { light: string; dark: string };
}

/** An element that repeats `style` (invalid; browsers keep the first) gets one merged declaration list. */
const mergeStyles = (svg: string): string =>
  svg.replace(/<[a-zA-Z][^>]*>/g, (tag) => {
    const styles = [...tag.matchAll(/ style="([^"]*)"/g)];
    if (styles.length < 2) return tag;
    const merged = styles.map((m) => (m[1] ?? '').replace(/;$/, '')).join(';');
    let first = true;
    return tag.replace(/ style="[^"]*"/g, () => {
      if (!first) return '';
      first = false;
      return ` style="${merged}"`;
    });
  });

/** Fluid size and no own label: the component sizes and labels the wrapper. */
const bare = (svg: string | null): string | null =>
  svg &&
  mergeStyles(svg).replace(/^<svg[^>]*>/, (root) =>
    root
      .replace(/ (?:width|height)="\d+"/g, '')
      .replace(/ role="img"/, '')
      .replace(/ aria-label="[^"]*"/, ''),
  );

/** The sub-16 px one-colour form is only in the designer's svg folder: svg/<dir>/<id>-small-mono.svg. */
const smallMono = (root: string, id: string): string | null => {
  const base = resolve(root, 'assets/brands/svg');
  for (const dir of readdirSync(base)) {
    const file = resolve(base, dir, `${id}-small-mono.svg`);
    if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  }
  return null;
};

const entry = (
  s: Pick<Source, 'id' | 'name' | 'kind' | 'placeholder'> & Omit<Partial<Source>, 'pair'>,
) => ({
  id: s.id,
  name: s.name,
  kind: s.kind,
  placeholder: s.placeholder,
  mark: bare(s.mark ?? null),
  mono: bare(s.markMono ?? null),
  small: bare(s.markSmall ?? null),
  smallMono: null as string | null,
  ticket: bare(s.ticket ?? null),
  ticketMono: bare(s.ticketMono ?? null),
});

export function composeBrandMarks(root: string): BrandMarks {
  const read = <T>(f: string): T =>
    JSON.parse(readFileSync(resolve(root, 'assets/brands', f), 'utf8'));
  const { brands, passbook } = read<{
    brands: Source[];
    passbook: { foil: Record<'light' | 'dark', string[]> & { accent: Foil['accent'] } };
  }>('brands.json');
  const foilSource = read<FoilSource>('foils.json').brands;
  const pill = readPill(read<Partial<FoilSource>>('foils.json'));
  const marks: BrandMarks['marks'] = {};
  const modes: BrandMarks['modes'] = {};
  const foils: BrandMarks['foils'] = {};
  for (const b of brands) {
    const f = foilSource[b.id];
    if (!f) throw new Error(`assets/brands/foils.json has no "${b.id}"`);
    if (b.foil.light.length !== 3 || b.foil.dark.length !== 3)
      throw new Error(`brand "${b.id}" needs three foil stops per theme`);
    marks[b.id] = { ...entry(b), smallMono: bare(smallMono(root, b.id)) };
    for (const [mode, m] of Object.entries(b.modes ?? {}))
      modes[`${b.id}-${mode}`] = {
        id: `${b.id}-${mode}`,
        brand: b.id,
        mode,
        name: m.label,
        mark: bare(m.mark) as string,
        mono: bare(m.mono) as string,
      };
    foils[b.id] = { ...withPill(f, pill), ...(b.paint ? { paint: b.paint } : {}) };
    if (b.pair) {
      marks[b.pair.id] = entry({
        ...b.pair,
        kind: b.kind,
        placeholder: b.placeholder,
        mark: b.pair.mark,
      });
      marks[b.pair.id] = {
        ...marks[b.pair.id],
        smallMono: bare(smallMono(root, b.pair.id)),
      } as never;
      foils[b.pair.id] = { ...withPill(f, pill), tagFace: b.pair.ticketFace };
    }
  }
  for (const [id, m] of Object.entries(marks))
    for (const form of ['mark', 'mono', 'small', 'smallMono', 'ticket', 'ticketMono'] as const) {
      const svg = m[form];
      if (svg !== null) assertSafeSvg(svg, `${id} ${form}`);
    }
  for (const [id, mm] of Object.entries(modes))
    for (const form of ['mark', 'mono'] as const) assertSafeSvg(mm[form], `${id} ${form}`);
  for (const [id, f] of Object.entries(foils)) assertFoilColours(id, f);
  const digit = brands.find((b) => b.id === 'quadcode')?.code?.digitDefault;
  const tokens = { light: [] as string[], dark: [] as string[] };
  for (const t of ['light', 'dark'] as const) {
    const stops = passbook.foil[t];
    const decl = [
      ...stops.map((hex, i) => [`--brand-passbook-f${i + 1}`, hex]),
      ['--brand-passbook-fa', passbook.foil.accent[t]],
      ...(digit ? [['--brand-quadcode-digit', digit[t]]] : []),
    ];
    for (const [name, hex] of decl) {
      assertColour(hex, `${name} ${t}`);
      tokens[t].push(`  ${name}: ${hex};`);
    }
  }
  if (!digit) throw new Error('brands.json: quadcode has no code.digitDefault');
  return { marks, modes, foils, tokens, digit };
}

/** Every value written into the css must be a plain hex colour. */
export function assertFoilColours(id: string, f: BrandMarks['foils'][string]): void {
  for (const theme of [f.light, f.dark]) {
    for (const c of [...theme.stops, theme.accent, theme.pillBg]) assertColour(c, `${id} foil`);
  }
  if (f.tagFace) assertColour(f.tagFace, `${id} ticketFace`);
  for (const p of f.paint ? [f.paint.light, f.paint.dark] : [])
    for (const c of [...p.f, p.l, p.o, p.a, p.ink]) assertColour(c, `${id} paint`);
}

const HEADER =
  '// Generated by tools/build-brand-marks.ts from assets/brands. Do not edit; run `npm run gen`.';

/** Files under src/generated, by relative path: one module per brand, shared types, and the all-brands index. */
export function brandMarksFiles({ marks, modes }: BrandMarks): Record<string, string> {
  const ids = Object.keys(marks);
  const files: Record<string, string> = {
    'brand-marks/types.ts': `${HEADER}

export interface BrandMarkData {
  id: string;
  name: string;
  kind: 'mechanism' | 'surface' | 'buddy';
  placeholder: boolean;
  mark: string | null;
  mono: string | null;
  small: string | null;
  smallMono: string | null;
  ticket: string | null;
  ticketMono: string | null;
}

/** A brand's mode icon: its own module, \`<brand>-<mode>\`. */
export interface ModeMarkData {
  id: string;
  brand: string;
  mode: string;
  name: string;
  mark: string;
  mono: string;
}

export const BRAND_IDS = ${JSON.stringify(ids, null, 2)} as const;
export type BrandId = (typeof BRAND_IDS)[number];
`,
    'brand-marks.ts': `${HEADER}
// The all-brands index. Entry bundles must not import it (they load one brand's module); see brand-mark-bundle.test.ts.

${ids.map((id, i) => `import { BRAND as b${i} } from './brand-marks/${id}.ts';`).join('\n')}
import type { BrandId, BrandMarkData } from './brand-marks/types.ts';

export { BRAND_IDS, type BrandId, type BrandMarkData } from './brand-marks/types.ts';

export const BRAND_MARKS: Record<BrandId, BrandMarkData> = {
${ids.map((id, i) => `  ${JSON.stringify(id)}: b${i},`).join('\n')}
};
`,
  };
  for (const id of ids)
    files[`brand-marks/${id}.ts`] = `${HEADER}
import type { BrandMarkData } from './types.ts';

export const BRAND: BrandMarkData = ${JSON.stringify(marks[id], null, 2)};
`;
  files['brand-marks/wallet-nodes.ts'] = walletNodesFile(HEADER, marks);
  for (const id of Object.keys(modes))
    files[`brand-marks/${id}.ts`] = `${HEADER}
import type { ModeMarkData } from './types.ts';

export const MODE: ModeMarkData = ${JSON.stringify(modes[id], null, 2)};
`;
  return files;
}

/** The digit colour defaults as a module, so shared code (Console, SSR, scanner) never hard-codes them. */
export function passCodeDigitTs({ digit }: BrandMarks): string {
  return `${HEADER}

export const DIGIT_DEFAULT = ${JSON.stringify(digit)} as const;
`;
}

const vars = (id: string, t: Theme, tagFace?: string, paint?: PaintTheme): string[] => [
  ...(paint
    ? [
        `  --brand-${id}-l: ${paint.l};`,
        `  --brand-${id}-o: ${paint.o};`,
        `  --brand-${id}-a: ${paint.a};`,
        `  --brand-${id}-ink: ${paint.ink};`,
      ]
    : []),
  ...t.stops.map((hex, i) => `  --brand-${id}-f${i + 1}: ${hex};`),
  `  --brand-${id}-fa: ${t.accent};`,
  `  --brand-${id}-pill: ${t.pillBg};`,
  ...(tagFace ? [`  --brand-${id}-face: ${tagFace};`] : []),
];

export function brandMarksCss({ foils, tokens }: BrandMarks): string {
  const ids = Object.keys(foils);
  const block = (theme: 'light' | 'dark') =>
    ids
      .flatMap((id) =>
        vars(id, foils[id]?.[theme] as Theme, foils[id]?.tagFace, foils[id]?.paint?.[theme]),
      )
      .concat(tokens[theme])
      .join('\n');
  const dark = ids
    .flatMap((id) => vars(id, foils[id]?.dark as Theme, foils[id]?.tagFace, foils[id]?.paint?.dark))
    .concat(tokens.dark)
    .map((l) => `  ${l}`)
    .join('\n');
  const hooks = ids
    .map(
      (id) =>
        `[data-brand="${id}"] {\n  --f1: var(--brand-${id}-f1);\n  --f2: var(--brand-${id}-f2);\n  --f3: var(--brand-${id}-f3);\n  --fa: var(--brand-${id}-fa);\n  --pill: var(--brand-${id}-pill);${foils[id]?.tagFace ? `\n  --tag-face: var(--brand-${id}-face);` : ''}${foils[id]?.paint ? `\n  --l: var(--brand-${id}-l);\n  --o: var(--brand-${id}-o);\n  --a: var(--brand-${id}-a);\n  --ink: var(--brand-${id}-ink);` : ''}\n}`,
    )
    .join('\n');
  return `/* Generated by tools/build-brand-marks.ts. Do not edit. */\n:root {\n${block('light')}\n}\n[data-theme="dark"] {\n${block('dark')}\n}\n@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${dark}\n  }\n}\n${hooks}\n`;
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..');
  const brands = composeBrandMarks(root);
  const out = resolve(root, 'src/generated');
  rmSync(resolve(out, 'brand-marks'), { recursive: true, force: true });
  mkdirSync(resolve(out, 'brand-marks'), { recursive: true });
  for (const [file, text] of Object.entries(brandMarksFiles(brands)))
    writeFileSync(resolve(out, file), text);
  writeFileSync(resolve(root, 'src/generated/brand-marks.css'), brandMarksCss(brands));
  writeFileSync(resolve(root, 'src/generated/pass-code-digit.ts'), passCodeDigitTs(brands));
}
