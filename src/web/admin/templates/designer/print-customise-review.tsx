import { Printer } from 'lucide-react';
import { PAPER_SPECS, type PaperSize } from '@/passkit/template/paper-sizes.ts';
import type { PrintDesignDetail } from '@/shared/contracts/print-designs.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { WizardReview, type WizardReviewSection } from '../../../ui/index.ts';
import { paperSizeLabel } from './paper-size-label.ts';
import { PrintIssues } from './print-issues.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintSampleButton } from './print-sample.tsx';

type Dict = Record<string, unknown>;
export type PrintStep = keyof typeof COPY.step;

/** The faces as the print shows them, with the stock's proportions. */
export const faceCount = (card: boolean, look: PrintLook): 1 | 2 =>
  card && look.faces === 'both' ? 2 : 1;

/** The rail's summary of the size step: "Letter" or "Card, landscape · 2 faces". */
export const sizeSummary = (size: PaperSize, card: boolean, look: PrintLook) =>
  card
    ? `${PAPER_SPECS[size].label} · ${COPY.facesCount(faceCount(card, look))}`
    : PAPER_SPECS[size].label;

/** The design, then the size and faces, each band with a way back, over the preview and what applying does. */
export function PrintCustomiseReview({
  orgId,
  size,
  paper,
  look,
  detail,
  card,
  manifest,
  passJson,
  preview,
  onEdit,
}: {
  orgId: string | undefined;
  size: PaperSize;
  paper: Dict;
  look: PrintLook;
  detail: PrintDesignDetail | undefined;
  card: boolean;
  manifest: Dict;
  passJson: Dict | null | undefined;
  preview: React.ReactNode;
  onEdit: (step: PrintStep) => void;
}) {
  const sections: WizardReviewSection<PrintStep>[] = [
    {
      id: 'design',
      title: COPY.step.design,
      items: [{ label: COPY.design, value: detail?.name ?? String(paper.design ?? COPY.none) }],
    },
    {
      id: 'size',
      title: COPY.step.size,
      items: [
        { label: COPY.size, value: paperSizeLabel(size) },
        ...(card
          ? [
              {
                label: COPY.faces,
                value: faceCount(card, look) === 2 ? COPY.facesBoth : COPY.facesFront,
              },
            ]
          : []),
      ],
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <WizardReview
        sections={sections}
        onEdit={onEdit}
        preview={preview}
        consequences={[{ icon: Printer, text: COPY.usesDesign }]}
      />
      <PrintIssues manifest={manifest} passJson={passJson} />
      <PrintSampleButton
        orgId={orgId}
        design={typeof paper.design === 'string' ? paper.design : undefined}
        size={size}
        look={look}
        paper={paper}
      />
    </div>
  );
}
