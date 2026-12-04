import { PAPER_SIZES, type PaperSize, stockOf } from '@/passkit/template/paper-sizes.ts';
import { PRINT_COPY } from '@/shared/copy/print.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { STOCK_LABEL } from '@/shared/copy/print-stock.ts';
import type { OpContext } from '@/shared/designer-ops/apply.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { FormField, SegmentedControl, Select, useWizard, WizardDialog } from '../../../ui/index.ts';
import { paperSizeLabel } from './paper-size-label.ts';
import { usePrintDesign } from './print-design-api.ts';
import { usePaperDesignSwitch } from './print-design-switch.tsx';
import { PrintDesignPicker } from './print-designs.tsx';
import { isDrawable, NoPreview } from './print-drawable.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintReview, type PrintStep } from './print-review.tsx';
import { PrintScene } from './print-scene.tsx';

type Dict = Record<string, unknown>;

const STEPS = (['design', 'size', 'review'] as const).map((id) => ({
  id,
  title: COPY.step[id],
  heading: COPY.heading[id],
}));

const SIZES = PAPER_SIZES.map((size) => ({ value: size, label: paperSizeLabel(size), size }));

/** The faces the preview shows: the front, and the back where the card has one. */
function Preview({
  designId,
  size,
  look,
  card,
}: {
  designId: string;
  size: PaperSize;
  look: PrintLook;
  card: boolean;
}) {
  const faces = card && look.faces === 'both' ? [0, 1] : [0];
  return (
    <div className="flex shrink-0 flex-row justify-center gap-2 @[34rem]:sticky @[34rem]:top-0 @[34rem]:w-44 @[34rem]:flex-col @[34rem]:order-last @[34rem]:self-start">
      {faces.map((face) => (
        <div
          key={face}
          className="w-28 overflow-hidden rounded-md border border-border bg-white @[34rem]:w-full [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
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
            <span className="block aspect-[1.586]">
              <NoPreview />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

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
  const wizard = useWizard<PrintStep>({
    steps: STEPS,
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
  const stock = stockOf(size);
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
      <div className="flex flex-col gap-4">
        <SegmentedControl
          label={COPY.stock}
          value={stock}
          options={(['paper', 'card'] as const).map((s) => ({ value: s, label: STOCK_LABEL[s] }))}
          onValueChange={(s) => {
            const first = PAPER_SIZES.find((z) => stockOf(z) === s);
            if (first && s !== stock) onSize(first);
          }}
        />
        <FormField label={PRINT_COPY.sizeLabel}>
          {(c) => (
            <Select
              {...c}
              tall
              className="w-full sm:w-72"
              options={SIZES.filter((o) => stockOf(o.size) === stock)}
              value={size}
              onValueChange={(v) => onSize(v as PaperSize)}
            />
          )}
        </FormField>
        {card ? (
          <SegmentedControl
            label={COPY.faces}
            value={paper.faces === 'front' ? 'front' : 'both'}
            options={[
              { value: 'both', label: COPY.facesBoth },
              { value: 'front', label: COPY.facesFront },
            ]}
            onValueChange={(faces) => onEdit({ faces })}
          />
        ) : null}
      </div>
    ),
    review: (
      <PrintReview
        orgId={orgId}
        size={size}
        paper={paper}
        look={look}
        detail={detail}
        card={card}
        manifest={manifest}
        passJson={passJson}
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
        <div className="flex flex-col gap-4 @[34rem]:flex-row @[34rem]:gap-6 @[43.5rem]:h-[36rem] @[43.5rem]:overflow-y-auto">
          {designId && wizard.id !== 'design' ? (
            <Preview designId={designId} size={size} look={look} card={card} />
          ) : null}
          <div className="min-w-0 flex-1">{body[wizard.id]}</div>
        </div>
      </WizardDialog>
      {change.dialog}
    </>
  );
}
