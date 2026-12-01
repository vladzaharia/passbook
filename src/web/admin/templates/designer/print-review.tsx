import type { SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import type { PrintDesignDetail } from '@/shared/contracts/print-designs.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { printLabel, PRINT_STOCK_COPY as STOCK } from '@/shared/copy/print-stock.ts';
import { WizardReview, type WizardReviewSection } from '../../../ui/index.ts';
import { paperSizeLabel } from './paper-size-label.ts';
import { PrintIssues } from './print-issues.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintSampleButton } from './print-sample.tsx';

type Dict = Record<string, unknown>;
export type PrintStep = keyof typeof COPY.step;

const word = (on: boolean) => (on ? COPY.on : COPY.off);

/** Everything the print has, by step, each with a way back to change it. */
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
  const custom = (paper.custom ?? {}) as { slots?: Record<string, SlotEdit>; options?: Dict };
  // Edits for a slot the design does not draw are orphans from an earlier design: not counted.
  const offered = detail ? new Set(detail.slots.map((x) => x.id)) : undefined;
  const edits = Object.entries(custom.slots ?? {}).filter(([id]) => !offered || offered.has(id));
  const hidden = edits.filter(([, e]) => e.hide).map(([id]) => id);
  const blocks = Array.isArray(paper.back) ? paper.back.length : 0;
  const palette =
    typeof paper.palette === 'string' ? paper.palette : paper.palette ? 'custom' : 'pass';
  const sections: WizardReviewSection<PrintStep>[] = [
    {
      id: 'design',
      title: COPY.step.design,
      items: [
        { label: COPY.design, value: detail?.name ?? String(paper.design ?? COPY.none) },
        { label: printLabel(size), value: paperSizeLabel(size) },
      ],
    },
    {
      id: 'options',
      title: COPY.step.options,
      items: [
        ...(detail?.options ?? []).map((o) => ({
          label: COPY.option(o.id),
          value: COPY.option(String(custom.options?.[o.id] ?? o.default)),
        })),
        ...(card
          ? [
              {
                label: COPY.faces,
                value: look.faces === 'front' ? COPY.facesFront : COPY.facesBoth,
              },
            ]
          : []),
        { label: COPY.ink, value: look.ink === 'mono' ? STOCK.mono : STOCK.colour },
        { label: COPY.logo, value: look.logo === 'hide' ? COPY.logoHide : COPY.logoShow },
        ...(card ? [{ label: COPY.punch, value: word(paper.punch === true) }] : []),
        { label: COPY.addToPhone, value: word(paper.add === true) },
      ],
    },
    {
      id: 'slots',
      title: COPY.step.slots,
      items: [
        { label: COPY.edits, value: edits.length },
        { label: COPY.hiddenSlots, value: hidden.length > 0 ? hidden.join(', ') : COPY.none },
      ],
    },
    {
      id: 'colours',
      title: COPY.step.colours,
      items: [{ label: COPY.palette, value: palette[0]?.toUpperCase() + palette.slice(1) }],
    },
    { id: 'back', title: COPY.step.back, items: [{ label: COPY.blocks, value: blocks }] },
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
