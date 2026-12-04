import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import type { PaperDesign } from '../../../passkit/template/paper.ts';
import { specDesignIn } from './pdf-spec-scene.ts';

/** `specDesignIn` over every design, statically: for the Worker, never the web. */
export const specDesignOf = (
  paper: PaperDesign,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): PrintDesign | undefined => specDesignIn(paper, designs);
