/** Checks of the additive `paper` keys against the print design registry (see paper-extras.ts). */

import { checkDesign } from '../print/check.ts';
import { facesOf, frameFor, hasFrame } from '../print/frames.ts';
import { derivePalette, type PaletteSource } from '../print/palette.ts';
import { defaultDesign, printContext, resolveId } from '../print/registry.ts';
import type { PrintNeed } from '../print/roles.ts';
import { roleKind } from '../print/roles.ts';
import type { PrintDesign } from '../print/schema.ts';
import { formatOf, isCard } from '../print/schema-base.ts';
import { DECOR_SLOTS, SERIAL, slotEditRefusal } from '../print/slot-rules.ts';
import type { Expr } from '../types.ts';
import { checkExpr, recodingFilter } from './expr.ts';
import { blockIssues } from './paper-block-issues.ts';
import type { PaperExtras } from './paper-extras.ts';
import { greyContrast } from './paper-ink.ts';
import { type PaperKind, STAFF_ONLY_KINDS } from './paper-schema.ts';
import type { PaperSize } from './paper-sizes.ts';

type Report = (
  code: string,
  message: string,
  path: string,
  params?: Record<string, string>,
) => void;
type Carries = 'scan' | 'lookup' | 'barcode' | undefined;

export interface DesignCheck {
  size: PaperSize;
  kind: PaperKind;
  holder?: boolean;
  extras: PaperExtras;
  designs: readonly PrintDesign[];
  /** What the template provides; absent skips the `needs` check. */
  has?: readonly PrintNeed[];
  /** Image slots the template ships; absent skips the art check. */
  images?: readonly string[];
  /** The org's resolved print colours; absent skips the colour half of the ground check. */
  colours?: PaletteSource;
  /** The org's site: undefined when no org is known (skips the check), null when it has none. */
  orgSite?: string | null;
  error: Report;
  warn: Report;
  checkExprAt: (value: Expr, path: string) => void;
  /** Whether a field or an expression can yield a door credential. */
  fieldCarries: (key: string) => Carries;
  exprCarries: (value: Expr) => Carries;
  /** The pass's field keys; absent when the pass is not known. */
  knownFields?: ReadonlySet<string>;
  /** How many template fields `paper.fields` prints. */
  printedFields?: number;
}

/** What lies under a code's own ground (02 1.4): an org edit never hides it. */
const GROUND_PARTS = new Set(['fill', 'motif']);

/** Whether a code of the design has a ground of its own (`well`, `none`). */
const hasGround = (design: PrintDesign): boolean => {
  const { parts } = printContext();
  return facesOf(design).some(({ frame }) =>
    [
      ...(frame.slots ?? []),
      ...(frame.parts ?? []).flatMap((u) => parts.get(u.part)?.slots ?? []),
    ].some((s) => s.type === 'code' && s.ground !== undefined && s.ground !== 'plate'),
  );
};
const MIN_CONTRAST = 4.5;

/** Every slot of a design by id, parts expanded. An id a face draws as decor and another as content is content: the editor lists it, so the save accepts it. */
export function slotsOf(design: PrintDesign): Map<string, string> {
  const { parts } = printContext();
  const out = new Map<string, string>();
  const put = (s: { id: string; type: string }) => {
    const had = out.get(s.id);
    if (had !== undefined && DECOR_SLOTS.has(s.type) && !DECOR_SLOTS.has(had)) return;
    out.set(s.id, s.type);
  };
  for (const { frame } of facesOf(design)) {
    for (const s of frame.slots ?? []) put(s);
    for (const use of frame.parts ?? []) for (const s of parts.get(use.part)?.slots ?? []) put(s);
  }
  return out;
}

export const hasClaimCode = (design: PrintDesign): boolean => {
  const { parts } = printContext();
  return facesOf(design).some(({ frame }) =>
    [
      ...(frame.slots ?? []),
      ...(frame.parts ?? []).flatMap((u) => parts.get(u.part)?.slots ?? []),
    ].some((s) => s.type === 'barcode' && s.link === 'claim'),
  );
};

export function designIssues(c: DesignCheck): void {
  const { extras, size, error, warn } = c;
  const card = isCard(formatOf(size));
  let design: PrintDesign | undefined;
  if (extras.design !== undefined) {
    const id = resolveId(extras.design, c.designs);
    design = c.designs.find((d) => d.id === id);
    if (!design) error('PAPER_DESIGN', 'Unknown print design.', 'paper.design');
    else if (!hasFrame(design, size))
      error('PAPER_DESIGN_SIZE', 'The design has no layout for this size.', 'paper.design');
    else if (!design.fits.kinds.includes(c.kind))
      error('PAPER_DESIGN_KIND', 'The design does not fit this kind of ticket.', 'paper.design');
    else if (c.has)
      for (const need of design.fits.needs.filter((n) => !c.has?.includes(n)))
        warn(
          'PAPER_DESIGN_NEEDS',
          'The design needs something this template lacks.',
          'paper.design',
          { name: need },
        );
  } else design = defaultDesign(c.kind, size, c.designs);

  if (extras.faces !== undefined) {
    if (!card) error('PAPER_FACES', 'faces applies to card sizes only.', 'paper.faces');
    else if (extras.faces === 'front' && design && !frameFor(design, size, 'solo'))
      error('PAPER_FACES', 'The design has no front-only layout.', 'paper.faces');
  }
  if (extras.punch === true && (!card || (design && !design.punch)))
    error('PAPER_PUNCH', 'The design has no hole punch layout for this size.', 'paper.punch');

  const slots = design ? slotsOf(design) : undefined;
  const grounded = design !== undefined && hasGround(design);
  const resolved = design && c.colours ? derivePalette(design, c.colours) : undefined;
  if (design && grounded)
    for (const i of checkDesign(design, {
      ...printContext(),
      registered: true,
      ...(resolved ? { palette: resolved } : {}),
    }))
      if (i.code === 'PRINT_CODE_GROUND')
        error('PAPER_GROUND', 'The design cannot draw its code ground.', 'paper.design', {
          name: i.detail,
        });
  for (const [id, edit] of extras.custom?.slots ?? []) {
    const path = `paper.custom.slots.${id}`;
    const type = slots?.get(id);
    if (!slots)
      error('PAPER_SLOT', 'There is no print design to edit this slot of.', path, { name: id });
    else if (type === undefined || (grounded && GROUND_PARTS.has(type)))
      error('PAPER_SLOT', 'This slot is not editable.', path, { name: id });
    else {
      const refusal = slotEditRefusal(type, edit);
      if (refusal === 'PAPER_SLOT_LOCKED')
        error(refusal, 'The code and footer are locked and cannot be edited.', path, { name: id });
      else if (refusal === 'PAPER_SLOT_DECOR')
        error(refusal, 'This part of the design has nothing to edit.', path, { name: id });
    }
    if (edit.role !== undefined && roleKind(edit.role) === undefined)
      error('PAPER_BIND', 'Unknown content role.', path, { name: edit.role });
    const second = type === 'barcode';
    const refuse = (carries: Carries) => {
      if (!carries) return;
      if (second)
        error('PAPER_SECOND_CODE', 'A second code never carries a door credential.', path);
      else if (carries === 'scan')
        error('PAPER_SCAN_CODE', 'The scan code is never printed.', path);
      else if (carries === 'barcode')
        error('PAPER_SCAN_CODE', 'The barcode message is never printed.', path);
      else error('PAPER_LOOKUP_FIELD', 'The scan lookup value is never printed.', path);
    };
    if (edit.field !== undefined) refuse(c.fieldCarries(edit.field));
    if (edit.expr !== undefined) {
      if (second && SERIAL.test(edit.expr))
        error('PAPER_SECOND_CODE', 'A second code never carries a door credential.', path);
      else if (second) {
        const problem = checkExpr(edit.expr);
        if (problem) error('PAPER_EXPR', problem, path);
        else if (recodingFilter(edit.expr))
          error('PAPER_EXPR', 'A printed expression cannot use the url or html filter.', path);
        else refuse(c.exprCarries(edit.expr));
      } else c.checkExprAt(edit.expr, path);
    }
    if (edit.text !== undefined && /\bpass\.scanCode\b/.test(edit.text)) refuse('scan');
  }
  for (const [id, value] of extras.custom?.options ?? []) {
    const path = `paper.custom.options.${id}`;
    const option = design?.options?.find((o) => o.id === id);
    if (design && !option?.values.includes(value))
      error('PAPER_OPTION', 'Unknown design option or value.', path, { name: id });
  }

  if (extras.add === true) {
    const staffOnly = STAFF_ONLY_KINDS.has(c.kind) || c.holder === false;
    if (staffOnly) error('PAPER_ADD', 'Add to phone is for holder tickets only.', 'paper.add');
    else if (design && !hasClaimCode(design))
      error('PAPER_ADD', 'The design has no add-to-phone code.', 'paper.add');
  }

  for (const [i, block] of (extras.back ?? []).entries()) {
    const path = `paper.back.${i}`;
    if ('text' in block) c.checkExprAt(block.text, `${path}.text`);
    else
      for (const [j, ref] of block.fields.entries()) {
        const carries = c.fieldCarries(ref.split('.').at(-1) ?? ref);
        if (carries === 'scan')
          error('PAPER_SCAN_CODE', 'This field carries the scan code.', `${path}.fields.${j}`);
        else if (carries)
          error(
            'PAPER_LOOKUP_FIELD',
            'This field carries a door credential.',
            `${path}.fields.${j}`,
          );
      }
  }

  blockIssues(c, design);

  const { palette, art } = extras;
  if (palette && typeof palette === 'object' && greyContrast(palette.bg, palette.fg) < MIN_CONTRAST)
    warn('PAPER_CONTRAST', 'The palette text is under 4.5 to 1 contrast.', 'paper.palette', {
      name: 'palette',
    });
  if (art && c.images)
    for (const face of ['front', 'back'] as const) {
      const slot = art[face];
      if (slot !== undefined && slot !== 'print' && !c.images.includes(slot))
        warn('PAPER_ART', 'The template has no such image.', `paper.art.${face}`, { name: slot });
    }
}
