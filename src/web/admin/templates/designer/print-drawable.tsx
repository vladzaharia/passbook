import { ImageOff } from 'lucide-react';
import { PRINT_DESIGN_INDEX } from '@/generated/print-designs.ts';
import { resolveId } from '@/passkit/print/registry.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { peekDesign } from './print-design-load.ts';

/** Whether the registry has this design to draw; one without shows a placeholder, never an empty box. */
export const isDrawable = (designId: string): boolean =>
  PRINT_DESIGN_INDEX.some((d) => d.id === resolveId(designId, PRINT_DESIGN_INDEX)) ||
  peekDesign(designId) !== undefined;

/** A neutral stand-in for a design with no preview, filling its box. */
export function NoPreview() {
  return (
    <span
      role="img"
      aria-label={COPY.noPreview}
      data-testid="print-no-preview"
      className="flex h-full min-h-10 w-full items-center justify-center bg-surface-sunken text-xs text-fg-muted"
    >
      <ImageOff aria-hidden className="size-4" />
    </span>
  );
}
