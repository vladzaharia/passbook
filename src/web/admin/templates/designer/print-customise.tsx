import { type PaperSize, stockOf } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import type { OpContext } from '@/shared/designer-ops/apply.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { useWizard, WizardDialog } from '../../../ui/index.ts';
import { PrintCustomisePreview } from './print-customise-preview.tsx';
import { PrintCustomiseReview, type PrintStep, sizeSummary } from './print-customise-review.tsx';
import { PrintSizeStep } from './print-customise-size.tsx';
import { usePrintDesign } from './print-design-api.ts';
import { usePaperDesignSwitch } from './print-design-switch.tsx';
import { PrintDesignPicker } from './print-designs.tsx';
import type { PrintLook } from './print-look.ts';

type Dict = Record<string, unknown>;

/** Choose design as the shared wizard: the design, the size and faces, review. */
export function PrintCustomise({
  open,
  onOpenChange,
  orgId,
  templateId,
  size,
  paper,
  manifest,
  passJson,
  look,
  card,
  onEdit,
  onSize,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string | undefined;
  templateId: string | undefined;
  size: PaperSize;
  paper: Dict;
  manifest: Dict;
  passJson: Dict | null | undefined;
  look: PrintLook;
  card: boolean;
  onEdit: (patch: PaperPatch, ctx?: OpContext) => void;
  onSize: (size: PaperSize) => void;
}) {
  const designId = typeof paper.design === 'string' ? paper.design : undefined;
  const detail = usePrintDesign(orgId, designId, size).data;
  const steps = [
    { id: 'design', summary: detail?.name },
    { id: 'size', summary: sizeSummary(size, card, look) },
    { id: 'review', summary: undefined },
  ] as const;
  const wizard = useWizard<PrintStep>({
    steps: steps.map((s) => ({
      id: s.id,
      title: COPY.step[s.id],
      heading: COPY.heading[s.id],
      summary: s.summary,
    })),
    errors: {},
    fieldStep: {},
    open,
    onFinish: () => onOpenChange(false),
  });
  const change = usePaperDesignSwitch({
    orgId,
    size,
    paper,
    passJson,
    apply: (design, ctx) => onEdit({ design }, ctx),
  });
  const body = {
    design: (
      <PrintDesignPicker
        orgId={orgId}
        templateId={templateId}
        size={size}
        current={designId}
        look={look}
        onPick={change.pick}
      />
    ),
    size: (
      <PrintSizeStep
        size={size}
        faces={paper.faces === 'front' ? 'front' : 'both'}
        card={card && stockOf(size) === 'card'}
        onSize={onSize}
        onFaces={(faces) => onEdit({ faces })}
      />
    ),
    review: (
      <PrintCustomiseReview
        orgId={orgId}
        size={size}
        paper={paper}
        look={look}
        detail={detail}
        card={card}
        manifest={manifest}
        passJson={passJson}
        preview={<PrintCustomisePreview designId={designId} size={size} look={look} card={card} />}
        onEdit={wizard.go}
      />
    ),
  } as const;
  return (
    <>
      <WizardDialog
        open={open}
        onOpenChange={onOpenChange}
        title={COPY.customise}
        wizard={wizard}
        finishLabel={COPY.finish}
      >
        {body[wizard.id]}
      </WizardDialog>
      {change.dialog}
    </>
  );
}
