import type { WarningCode } from '@/passkit/warning-codes.ts';
import { named, type Words } from './issues-named.ts';

export const PAPER_WORDS = {
  PAPER_ART_RES: 'The print image is under 300 dpi at its largest use. It prints soft.',
  PAPER_FIELD: named(
    'A printed field is not on the pass.',
    ['name'],
    (p) => `${p.name} is not on the pass.`,
  ),
  PAPER_FIELD_UNDRAWN: 'A card, strip, permit or coupon prints no extra fields.',
  PAPER_CONTRAST:
    'The pass colours are too light for black and white. It prints in black and white.',
  PAPER_ART: named(
    'A print image is not on the template.',
    ['name'],
    (p) => `The template has no ${p.name} image.`,
  ),
  PAPER_DESIGN_NEEDS: named(
    'The print design needs something this template lacks.',
    ['name'],
    (p) => `The design needs ${p.name}. It draws without it.`,
  ),
  PAPER_BLOCK: named(
    'A printed block cannot print.',
    ['name'],
    (p) => `Block ${p.name} cannot print. Check its text and size.`,
  ),
  PAPER_BLOCK_BIND: named(
    'A printed block reads something that is not on paper.',
    ['name'],
    (p) => `Block ${p.name} reads something that is not on paper.`,
  ),
  PAPER_BLOCK_KEEP: named(
    'Too many printed blocks are kept.',
    ['name'],
    (p) => `Keep at most ${p.name} blocks. The rest can be left out to fit.`,
  ),
  PAPER_BLOCK_FIT: named(
    'A printed block changed to fit.',
    ['name'],
    (p) => `Block ${p.name} was made smaller, shortened or left out to fit.`,
  ),
  PAPER_SHEET: 'A home sheet applies to card and strip sizes only.',
  PAPER_INPUT: named(
    'A printed field names an input the template does not have.',
    ['name'],
    (p) => `${p.name} is not an input of this template.`,
  ),
} satisfies Partial<Record<WarningCode, Words>>;
