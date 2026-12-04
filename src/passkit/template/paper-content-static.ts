import { PRINT_DESIGNS } from '../../generated/print-designs.ts';
import { type PaperContent, type PaperContentInput, paperContent as content } from './paper-content.ts';

export type { PaperContent, PaperContentInput };

/** `paperContent` over every design, statically: for the Worker and tools, never the web. */
export function paperContent(input: PaperContentInput): PaperContent {
  return content({ ...input, designs: input.designs ?? PRINT_DESIGNS });
}
