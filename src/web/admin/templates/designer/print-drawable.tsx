import { ImageOff } from 'lucide-react';
import { PRINT_DESIGNS } from '@/generated/print-designs.ts';
import { resolveId } from '@/passkit/print/registry.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';

/** Whether the registry has this design to draw; one without shows a placeholder, never an empty box. */
export const isDrawable = (designId: string): boolean =>
  PRINT_DESIGNS.some((d) => d.id === resolveId(designId, PRINT_DESIGNS));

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
