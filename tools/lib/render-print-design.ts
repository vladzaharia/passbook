// The pure parts of tools/render-print-design.ts: arguments, the combination matrix, the report.

export const FACE_ARGS = ['both', 'front', 'solo', 'all'] as const;
export const INK_ARGS = ['colour', 'mono', 'both'] as const;
export const CONTENT_ARGS = ['sample', 'worst', 'plain', 'both'] as const;

export interface RenderArgs {
  design: string;
  /** `all`, or one size id such as `cr80`. */
  size: string;
  faces: (typeof FACE_ARGS)[number];
  ink: (typeof INK_ARGS)[number];
  content: (typeof CONTENT_ARGS)[number];
  accent?: string;
  /** Replaces the holder name (`--holder`) or the pass type (`--type`) of the sample or worst-case content. */
  holder?: string;
  type?: string;
  /** A picture file drawn as the holder photo; none by default. */
  photo?: string;
  out: string;
}

export const USAGE =
  'usage: npx tsx tools/render-print-design.ts --design <id> [--size <size>|all] [--faces both|front|solo|all] [--ink colour|mono|both] [--content sample|worst|plain|both] [--accent <hex>] [--photo <file>] [--holder <name>] [--type <word>] --out <dir>';

const oneOf = <T extends string>(flag: string, value: string, allowed: readonly T[]): T => {
  if (!(allowed as readonly string[]).includes(value))
    throw new Error(`--${flag} takes ${allowed.join(', ')}, not "${value}"\n${USAGE}`);
  return value as T;
};

export function parseArgs(argv: readonly string[]): RenderArgs {
  const given = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i] ?? '';
    const value = argv[i + 1];
    if (!flag.startsWith('--') || value === undefined || value.startsWith('--'))
      throw new Error(`bad argument "${flag}"\n${USAGE}`);
    given.set(flag.slice(2), value);
  }
  const known = [
    'design',
    'size',
    'faces',
    'ink',
    'content',
    'accent',
    'holder',
    'type',
    'photo',
    'out',
  ];
  for (const k of given.keys())
    if (!known.includes(k)) throw new Error(`unknown flag --${k}\n${USAGE}`);
  const design = given.get('design');
  const out = given.get('out');
  if (!design || !out) throw new Error(`--design and --out are required\n${USAGE}`);
  const accent = given.get('accent');
  if (accent !== undefined && !/^#[0-9a-fA-F]{6}$/.test(accent))
    throw new Error(`--accent takes a #rrggbb colour, not "${accent}"`);
  const photo = given.get('photo');
  return {
    design,
    size: given.get('size') ?? 'all',
    faces: oneOf('faces', given.get('faces') ?? 'all', FACE_ARGS),
    ink: oneOf('ink', given.get('ink') ?? 'both', INK_ARGS),
    content: oneOf('content', given.get('content') ?? 'both', CONTENT_ARGS),
    ...(accent ? { accent: accent.toLowerCase() } : {}),
    ...(given.get('holder') ? { holder: given.get('holder') } : {}),
    ...(given.get('type') ? { type: given.get('type') } : {}),
    ...(photo ? { photo } : {}),
    out,
  };
}

/** A file-name part from free text. */
const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);

export type PageFace = 'front' | 'back' | 'solo';

export interface Combo {
  size: string;
  face: PageFace;
  content: 'sample' | 'worst' | 'plain';
  ink: 'colour' | 'mono';
  /** The engine run that draws the page: `both` gives front and back, `front` the solo face. */
  run: 'both' | 'front';
  /** File stem. */
  name: string;
}

const FACE_SETS: Record<RenderArgs['faces'], readonly PageFace[]> = {
  both: ['front', 'back'],
  front: ['front'],
  solo: ['solo'],
  all: ['front', 'back', 'solo'],
};

/** Every size x face x content x ink the arguments ask for, limited to the faces the design has. */
export function combos(
  args: Pick<RenderArgs, 'size' | 'faces' | 'ink' | 'content' | 'accent' | 'holder' | 'type'>,
  available: readonly { size: string; face: PageFace }[],
): Combo[] {
  const sizes = [...new Set(available.map((a) => a.size))].sort();
  if (args.size !== 'all' && !sizes.includes(args.size))
    throw new Error(`the design has no size "${args.size}" (it has ${sizes.join(', ')})`);
  // `plain` is the sample with a title that does not carry the org name; `both` leaves it out.
  const contents = args.content === 'both' ? (['sample', 'worst'] as const) : [args.content];
  const inks = args.ink === 'both' ? (['colour', 'mono'] as const) : [args.ink];
  const out: Combo[] = [];
  for (const size of sizes) {
    if (args.size !== 'all' && args.size !== size) continue;
    for (const face of FACE_SETS[args.faces]) {
      if (!available.some((a) => a.size === size && a.face === face)) continue;
      for (const content of contents)
        for (const ink of inks)
          out.push({
            size,
            face,
            content,
            ink,
            run: face === 'solo' ? 'front' : 'both',
            name: `${size}-${face}-${content}-${ink}${args.accent ? `-${args.accent.slice(1)}` : ''}${args.holder ? `-${slug(args.holder)}` : ''}${args.type ? `-${slug(args.type)}` : ''}`,
          });
    }
  }
  return out;
}

/** What one rendered page measured. */
export interface PageReport {
  name: string;
  /** The decoded door code, or null when no code decoded. */
  decoded: string | null;
  /** Whether a code was expected on the page. */
  hasCode: boolean;
  dots: number | null;
  /** The code's ground as drawn (`well` also stands for `none`: both draw no plate), null with no code. */
  ground: 'plate' | 'well' | 'none' | null;
  /** The ground the design declares for the code; a drawn ground that differs is a silent fallback. */
  declared?: 'plate' | 'well' | 'none';
  quiet: number | null;
  dropped: number;
  moved: number;
  /** Block ids dropped or moved, for the table. */
  changes?: string[];
  /** Block ids of a region this size omits (6E5): not a drop, never fails the run. */
  omitted?: string[];
  /** Things drawn past the page edge or a block left without room. */
  clipped: string[];
}

export function reportRows(pages: readonly PageReport[]): string[][] {
  const head = [
    'face',
    'qr',
    'ground',
    'dots',
    'quiet',
    'dropped',
    'moved',
    'clipped',
    'changes',
    'omitted',
  ];
  const fmt = (n: number | null) => (n === null ? '-' : String(Math.round(n * 100) / 100));
  return [
    head,
    ...pages.map((p) => [
      p.name,
      p.hasCode ? (p.decoded ?? 'FAIL') : '-',
      p.ground ?? '-',
      fmt(p.dots),
      fmt(p.quiet),
      String(p.dropped),
      String(p.moved),
      p.clipped.length ? p.clipped.join('; ') : '-',
      p.changes?.length ? p.changes.join(' ') : '-',
      p.omitted?.length ? p.omitted.join(' ') : '-',
    ]),
  ];
}

export function formatTable(rows: readonly string[][]): string {
  const widths = (rows[0] ?? []).map((_, c) => Math.max(...rows.map((r) => (r[c] ?? '').length)));
  return rows
    .map((r) =>
      r
        .map((cell, c) => cell.padEnd(widths[c] ?? 0))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

/** A face whose code was drawn on a different ground than the design declares (a silent fallback). */
export const groundFell = (p: PageReport): boolean =>
  p.hasCode &&
  p.declared !== undefined &&
  (p.declared === 'plate' ? p.ground !== 'plate' : p.ground === 'plate');

/** Exit code: 1 on any decode failure, clipped box or ground fallback. */
export const exitCode = (pages: readonly PageReport[]): 0 | 1 =>
  pages.some((p) => (p.hasCode && p.decoded === null) || p.clipped.length > 0 || groundFell(p))
    ? 1
    : 0;

const PHOTO_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
};

/** A picture file as a data URI the SVG page can draw. */
export function photoRef(file: string, bytes: Uint8Array): string {
  const type = PHOTO_TYPES[file.split('.').pop()?.toLowerCase() ?? ''];
  if (!type) throw new Error(`--photo takes a png, jpg or svg file, not "${file}"`);
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
}

/** The slice of a scene item the edge check reads. */
export interface EdgeItem {
  type: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  width?: number;
  baseline?: number;
  size?: number;
  rotate?: number;
  runs?: { text: string }[];
  items?: EdgeItem[];
}

/** Labels of text and codes whose box, after the rotation of every enclosing group, leaves the page. */
export function pastEdge(items: readonly EdgeItem[], wMm: number, hMm: number): string[] {
  const eps = 0.05;
  const out: string[] = [];
  const walk = (list: readonly EdgeItem[], tx: number, ty: number, deg: number): void => {
    const rad = (deg * Math.PI) / 180;
    const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
    for (const i of list) {
      if (i.type === 'group') {
        // Translate, then rotate about the translated origin: a child's offset turns with the group.
        const gx = tx + (i.x ?? 0) * cos - (i.y ?? 0) * sin;
        const gy = ty + (i.x ?? 0) * sin + (i.y ?? 0) * cos;
        walk(i.items ?? [], gx, gy, deg + (i.rotate ?? 0));
        continue;
      }
      if (i.type === 'clip') walk(i.items ?? [], tx, ty, deg);
      let box: [number, number, number, number] | null = null;
      if (i.type === 'text')
        box = [i.x ?? 0, (i.baseline ?? 0) - (i.size ?? 0), i.width ?? 0, i.size ?? 0];
      else if (i.type === 'code') box = [i.x ?? 0, i.y ?? 0, i.w ?? 0, i.h ?? 0];
      if (!box) continue;
      const [bx, by, bw, bh] = box;
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [cx, cy] of [
        [bx, by],
        [bx + bw, by],
        [bx, by + bh],
        [bx + bw, by + bh],
      ] as const) {
        xs.push(tx + cx * cos - cy * sin);
        ys.push(ty + cx * sin + cy * cos);
      }
      if (
        Math.min(...xs) < -eps ||
        Math.max(...xs) > wMm + eps ||
        Math.min(...ys) < -eps ||
        Math.max(...ys) > hMm + eps
      )
        out.push(i.type === 'text' ? `"${i.runs?.[0]?.text.slice(0, 16)}"` : i.type);
    }
  };
  walk(items, 0, 0, 0);
  return out;
}
