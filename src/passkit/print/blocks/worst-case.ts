/**
 * The save-time proof of fitting (03 3.5, 3.10): a design and an org's block lists laid out once at one
 * size with the longest data the sample bounds below (roles 80, scope 60, a bound field 120, terms 500
 * characters). Longer values are not capped at print time; a `keep` block is never left undrawn for
 * any length, so the proof for `keep` is "dropped or not drawn", and an ellipsis is only a warning.
 * Deterministic: no clock, no randomness, one `layoutFaces` per call. Cost: one layout of the size's
 * faces, the fitter's stress input (about 150 ms on the heaviest list); a caller runs it once per
 * size per save.
 */
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import type { PaperSize } from '../../template/paper-sizes.ts';
import { C128_MODULES } from '../check-types.ts';
import { layoutFaces } from '../layout.ts';
import type { LayoutContent } from '../layout-types.ts';
import { ROLES } from '../roles.ts';
import type { PrintDesign, PrintPart } from '../schema.ts';
import type { Block, BlockLists } from './schema.ts';
import type { FitEvent } from './types.ts';

/** A wide-glyph word sequence of exactly `n` characters: wraps at every width, never shorter than real text. */
export function longText(n: number): string {
  const words = ['Wwmmwm', 'Mmwwmmw', 'Wmwmw', 'Mwwmmwmw'];
  let out = '';
  for (let i = 0; out.length < n; i++) out += `${i ? ' ' : ''}${words[i % words.length]}`;
  return out.slice(0, n).replace(/ $/, 'w');
}

/** The longest `org.website` the settings contract takes (2048 characters), kept to a plain https URL. */
export const WORST_ORG_SITE = `https://${'a'.repeat(60)}.example.com/${'w-'.repeat(1010)}`.slice(
  0,
  2048,
);
/** A QR of that many bytes at level M is a version 40 symbol, the densest there is. */
const DENSEST_QR_MODULES = 177;

/** Entries a list or `columns` block may hold at most (03 3.9: 12 fixed lines). */
const LIST_ENTRIES = 12;
const EXTRAS = 8;
const TEXT_ROLES: Record<string, number> = { terms: 500 };
const SCOPE = ['holder', 'title', 'venue', 'address', 'room', 'type', 'seat'] as const;
const TIMES = ['start', 'end', 'doors', 'validFrom', 'validUntil'] as const;

/** The longest data a pass can bring: every role, scope value, bound field and extra at its widest. */
export function worstContent(fieldKeys: Iterable<string>): LayoutContent {
  const roles: Record<string, string | string[]> = {};
  for (const [role, kind] of Object.entries(ROLES)) {
    if (kind === 'text') roles[role] = longText(TEXT_ROLES[role] ?? 80);
    else if (kind === 'list')
      roles[role] = Array.from({ length: LIST_ENTRIES }, (_, i) => longText(60 - (i % 3)));
  }
  const times = Object.fromEntries(TIMES.map((t) => [t, Date.UTC(2026, 8, 30, 22, 30)]));
  for (const t of TIMES) roles[t] = 'Wednesday, September 30, 2026 at 10:30 PM';
  return {
    roles,
    fields: Object.fromEntries([...fieldKeys].map((k) => [k, longText(120)])),
    extras: Array.from({ length: EXTRAS }, (_, i) => ({
      label: longText(24 - i),
      text: longText(100),
    })),
    scope: Object.fromEntries(SCOPE.map((k) => [k, longText(60)])),
    times,
    brand: longText(30),
    zone: 'America/Los_Angeles',
  };
}

export interface WorstCase {
  size: PaperSize;
  /** What fitting did on the sample, in the fitter's own stable order. */
  events: FitEvent[];
}

/** The template's own print inputs, so the sample lays out what a real print of it does. */
export interface SampleOptions {
  options?: Readonly<Record<string, string>>;
  faces?: 'both' | 'front';
}

/** Fits the lists at one size on the worst-case data. `parts` are the registry's, for designs that use them. */
export function worstCase(
  design: PrintDesign,
  size: PaperSize,
  lists: BlockLists,
  parts: ReadonlyMap<string, PrintPart>,
  fieldKeys: Iterable<string> = [],
  using: SampleOptions = {},
): WorstCase {
  const art: Record<string, string> = {};
  for (const list of Object.values(lists))
    for (const b of list ?? []) if (b.kind === 'image') art[b.slot] = 'worst';
  const { fit } = layoutFaces({
    design,
    size,
    mode: 'live',
    ...(using.faces ? { faces: using.faces } : {}),
    ...(using.options ? { options: using.options } : {}),
    content: worstContent(fieldKeys),
    colours: { pass: { bg: '#1d3557', fg: '#ffffff', label: '#e63946' } },
    images: { logo: 'logo', photo: 'photo', art },
    code: {
      value: DEMO_PRINT_CODE,
      draw: (sym) =>
        sym === 'qr' ? { drawing: 'qr', modules: 25 } : { drawing: 'c128', modules: C128_MODULES },
    },
    second: {
      draw: (sym, value) =>
        sym === 'qr' && value ? { drawing: 'qr', modules: DENSEST_QR_MODULES } : undefined,
    },
    links: { orgSite: WORST_ORG_SITE },
    credentials: {},
    parts,
    blocks: lists,
  });
  return { size, events: fit };
}

/** What each fit event means for the proof: a keep block lost, a warning for any block, or nothing. */
const WEIGHT: Record<FitEvent['event'], 'loss' | 'warn' | 'none'> = {
  dropped: 'loss',
  overflow: 'loss',
  ellipsized: 'warn',
  cut: 'warn',
  moved: 'warn',
  shrunk: 'none',
  unmapped: 'none',
  demoted: 'none',
};

export interface Finding {
  code: 'PAPER_BLOCK_KEEP' | 'PAPER_BLOCK_FIT';
  block: string;
  event: FitEvent['event'];
  size: string;
}

/**
 * The save-time findings of one sample: a `keep` block dropped or not drawn is an error; an ellipsis
 * on it, or any cut, move or drop of another block, a warning. `only` limits it to the blocks an
 * org stored; the design's own baseline is checked when the design is built.
 */
export function findings(
  sample: WorstCase,
  keeps: ReadonlySet<string>,
  only?: ReadonlySet<string>,
): Finding[] {
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const e of sample.events) {
    const weight = WEIGHT[e.event];
    if (weight === 'none' || (only && !only.has(e.block))) continue;
    const code = keeps.has(e.block) && weight === 'loss' ? 'PAPER_BLOCK_KEEP' : 'PAPER_BLOCK_FIT';
    const key = `${code}|${e.block}|${e.event}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ code, block: e.block, event: e.event, size: e.size });
  }
  return out;
}

/** The ids of blocks marked `keep` in the lists. */
export function keepIds(...lists: (readonly Block[] | undefined)[]): Set<string> {
  return new Set(lists.flatMap((l) => (l ?? []).filter((b) => b.keep).map((b) => b.id)));
}
