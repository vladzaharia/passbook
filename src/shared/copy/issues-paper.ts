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
  PAPER_INK: 'The pass colours are too light for black and white. It prints in black and white.',
  PAPER_SHEET: 'A home sheet applies to card and strip sizes only.',
  PAPER_INPUT: named(
    'A printed field names an input the template does not have.',
    ['name'],
    (p) => `${p.name} is not an input of this template.`,
  ),
} satisfies Partial<Record<WarningCode, Words>>;
