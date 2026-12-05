import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PAPER_SPECS } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { faceCount } from './print-customise-review.tsx';
import { isDrawable, NoPreview } from './print-drawable.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintScene } from './print-scene.tsx';

/** The faces the print has, drawn in the stock's proportions so the review does not jump as they load. */
export function PrintCustomisePreview({
  designId,
  size,
  look,
  card,
}: {
  designId: string | undefined;
  size: PaperSize;
  look: PrintLook;
  card: boolean;
}) {
  if (!designId) return null;
  const { widthMm, heightMm } = PAPER_SPECS[size];
  const faces = Array.from({ length: faceCount(card, look) }, (_, i) => i);
  return (
    <div className="flex justify-center gap-3 rounded-lg border border-border bg-surface-sunken p-3">
      {faces.map((face) => (
        <div
          key={face}
          className="w-36 max-w-full overflow-hidden rounded-md border border-border bg-white shadow-sm [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
          style={{ aspectRatio: `${widthMm} / ${heightMm}` }}
        >
          {isDrawable(designId) ? (
            <PrintScene
              designId={designId}
              size={size}
              look={look}
              face={face}
              label={`${COPY.preview}: ${COPY.face[face === 0 ? 'front' : 'back']}`}
            />
          ) : (
            <NoPreview />
          )}
        </div>
      ))}
    </div>
  );
}
