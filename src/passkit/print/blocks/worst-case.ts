/**
 * The save-time proof of fitting (03 3.5, 3.10): a design and an org's block lists laid out once at one
 * size with the longest data the limits allow, and what fitting did to each block. A block that
 * survives this sample survives any pass whose data is shorter. Deterministic: no clock, no
 * randomness, one `layoutFaces` per call. Cost: one layout of the size's faces, the fitter's stress
 * input (about 150 ms on the heaviest list); a caller runs it once per size per save.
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

/** Fits the lists at one size on the worst-case data. `parts` are the registry's, for designs that use them. */
export function worstCase(
  design: PrintDesign,
  size: PaperSize,
  lists: BlockLists,
  parts: ReadonlyMap<string, PrintPart>,
  fieldKeys: Iterable<string> = [],
): WorstCase {
  const art: Record<string, string> = {};
  for (const list of Object.values(lists))
    for (const b of list ?? []) if (b.kind === 'image') art[b.slot] = 'worst';
  const { fit } = layoutFaces({
    design,
    size,
    mode: 'live',
    content: worstContent(fieldKeys),
    colours: { pass: { bg: '#1d3557', fg: '#ffffff', label: '#e63946' } },
    images: { logo: 'logo', photo: 'photo', art },
    code: {
      value: DEMO_PRINT_CODE,
      draw: (sym) =>
        sym === 'qr' ? { drawing: 'qr', modules: 25 } : { drawing: 'c128', modules: C128_MODULES },
    },
    credentials: {},
    parts,
    blocks: lists,
  });
  return { size, events: fit };
}

/** Events that cost a `keep` block its place or its words. */
const LOSSES = new Set<FitEvent['event']>(['dropped', 'ellipsized', 'overflow']);
/** Events that cost any block something; `shrunk` and `unmapped` are not losses (`PAPER_BLOCK_REGION` names the latter). */
const EVENTS = new Set<FitEvent['event']>(['cut', 'moved', 'dropped', 'ellipsized', 'overflow']);

export interface Finding {
  code: 'PAPER_BLOCK_KEEP' | 'PAPER_BLOCK_FIT';
  block: string;
  event: FitEvent['event'];
  size: string;
}

/** The save-time findings of one sample: a lost `keep` block is an error, any other event a warning. */
export function findings(sample: WorstCase, keeps: ReadonlySet<string>): Finding[] {
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const e of sample.events) {
    if (!EVENTS.has(e.event)) continue;
    const code = keeps.has(e.block) && LOSSES.has(e.event) ? 'PAPER_BLOCK_KEEP' : 'PAPER_BLOCK_FIT';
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
