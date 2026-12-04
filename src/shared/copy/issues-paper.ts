import type { WarningCode } from '@/passkit/warning-codes.ts';
import { named, type Words } from './issues-named.ts';

/** A kept block that cannot print: the server's message and the designer's banner. */
export const keepNoFit = (name: string) =>
  `${name} does not fit. Shorten it, move it, or turn off Keep.`;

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
  PAPER_BLOCK_IMAGE: named(
    'A printed image block names art the template does not have.',
    ['name'],
    (p) => `${p.name} is not an image of this template. The block draws nothing.`,
  ),
  PAPER_BLOCK_FIT: named(
    'A printed block loses room on the longest data.',
    ['name', 'size', 'what', 'fix'],
    (p) => `Block ${p.name} is ${p.what} at ${p.size} on long text. ${p.fix}`,
  ),
  PAPER_BLOCK_REGION: named(
    'A printed block is in a region that does not take it.',
    ['name'],
    (p) => `Block ${p.name} does not fit this region. It draws nothing.`,
  ),
  PAPER_BLOCK_CODE: named(
    'A printed code links to the org site, and the org has none.',
    ['name'],
    (p) => `The org has no site, so code ${p.name} prints blank.`,
  ),
  PAPER_SHEET: 'A home sheet applies to card and strip sizes only.',
  PAPER_INPUT: named(
    'A printed field names an input the template does not have.',
    ['name'],
    (p) => `${p.name} is not an input of this template.`,
  ),
} satisfies Partial<Record<WarningCode, Words>>;
