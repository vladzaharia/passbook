import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import type { PrintDesignDetail } from '@/shared/contracts/print-designs.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { printLabel } from '@/shared/copy/print-stock.ts';
import { WizardReview, type WizardReviewSection } from '../../../ui/index.ts';
import { paperSizeLabel } from './paper-size-label.ts';
import { PrintIssues } from './print-issues.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintSampleButton } from './print-sample.tsx';

type Dict = Record<string, unknown>;
export type PrintStep = keyof typeof COPY.step;

/** The design, size and faces, each with a way back to change it. */
export function PrintReview({
  orgId,
  size,
  paper,
  look,
  detail,
  card,
  manifest,
  passJson,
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
        { label: printLabel(size), value: paperSizeLabel(size) },
        ...(card
          ? [
              {
                label: COPY.faces,
                value: look.faces === 'front' ? COPY.facesFront : COPY.facesBoth,
              },
            ]
          : []),
      ],
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <WizardReview sections={sections} onEdit={onEdit} />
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
