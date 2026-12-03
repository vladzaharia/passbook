import {
  type PaperBarcode,
  type PaperInk,
  type PaperKind,
  STAFF_ONLY_KINDS,
} from '@/passkit/template/paper-schema.ts';
import {
  PAPER_SHEETS,
  type PaperSheet,
  type PaperSize,
  sheetApplies,
  sheetFits,
} from '@/passkit/template/paper-sizes.ts';
import { carriedExtras } from '@/shared/designer-ops/apply-paper-extras.ts';
import { copy } from '@/shared/designer-ops/apply-pass.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';

/** One edit of the manifest's `paper` block. `null` drops the block: the layout is derived again. */
export type PaperPatch = null | {
  size?: PaperSize;
  /** Card sizes: print both faces on a home sheet. `null` prints the card at its own size. */
  sheet?: PaperSheet | null;
  barcode?: PaperBarcode;
  fields?: string[];
  terms?: string;
  holder?: boolean | undefined;
  /** The class the layout resolves to (a derived one has no `kind`): what "default" means for `holder`. */
  effectiveKind?: PaperKind;
  /** `null` goes back to the layout derived from the template. */
  kind?: PaperKind | null;
  ink?: PaperInk;
  fold?: boolean;
  /** Extra "Bring" lines, one per line. */
  bring?: string;
  buddy?: boolean;
  /** Print design keys (01 3.1); `null` removes one. */
  design?: string | null;
  faces?: 'both' | 'front' | null;
  punch?: boolean | null;
  palette?: 'pass' | 'brand' | { bg: string; fg: string; accent: string } | null;
  art?: { front?: string; back?: string; focus?: [number, number] } | null;
  logo?: 'show' | 'hide' | null;
  add?: boolean | null;
  /** The design's chosen options by id; `null` clears them. */
  options?: Record<string, string> | null;
};

/**
 * Writes the block with the same shape paper.ts validates: schema 1, size and barcode always, and
 * the rest (`fields`, `terms`, `holder: false`, `kind`, `ink: mono`, `fold: false`, `bring`, `buddy: true`)
 * only when set. A patch on a derived layout starts from the
 * defaults (Letter, QR).
 */
export function setPaper(doc: DesignDoc, patch: PaperPatch): DesignDoc {
  const next = copy(doc);
  if (patch === null) {
    delete next.manifest.paper;
    return next;
  }
  const old =
    next.manifest.paper && typeof next.manifest.paper === 'object'
      ? (next.manifest.paper as Record<string, unknown>)
      : {};
  const block: Record<string, unknown> = {
    schema: 1,
    size: patch.size ?? old.size ?? 'letter',
    barcode: patch.barcode ?? old.barcode ?? 'qr',
  };
  // Only a card or strip takes a sheet; a size change never carries one the schema would warn on.
  const sheet = 'sheet' in patch ? patch.sheet : old.sheet;
  if (
    typeof sheet === 'string' &&
    (PAPER_SHEETS as readonly string[]).includes(sheet) &&
    sheetFits(block.size as PaperSize, sheet as PaperSheet) &&
    sheetApplies(block.size as PaperSize)
  )
    block.sheet = sheet;
  const fields = patch.fields ?? old.fields;
  if (Array.isArray(fields) && fields.length > 0) block.fields = fields;
  const terms = 'terms' in patch ? patch.terms : old.terms;
  if (typeof terms === 'string' ? terms.trim() : terms) block.terms = terms;
  const edited = 'holder' in patch;
  const holder = edited ? patch.holder : old.holder;
  const kind = 'kind' in patch ? patch.kind : old.kind;
  const effective = typeof kind === 'string' ? (kind as PaperKind) : patch.effectiveKind;
  // A holder edit is written only when it differs from the class's default (staff-only for an ID,
  // else open). An earlier word of the author's stays through a kind change.
  const staffByDefault = effective !== undefined && STAFF_ONLY_KINDS.has(effective);
  if (typeof holder === 'boolean' && (!edited || holder === staffByDefault)) block.holder = holder;
  if (typeof kind === 'string') block.kind = kind;
  const ink = patch.ink ?? old.ink;
  if (ink === 'mono') block.ink = ink;
  const fold = 'fold' in patch ? patch.fold : old.fold;
  if (fold === false) block.fold = false;
  const bring = 'bring' in patch ? patch.bring : old.bring;
  if (typeof bring === 'string' && bring.trim()) block.bring = bring;
  const buddy = 'buddy' in patch ? patch.buddy : old.buddy;
  if (buddy === true) block.buddy = true;
  Object.assign(block, carriedExtras(old, patch));
  next.manifest.paper = block;
  return next;
}
