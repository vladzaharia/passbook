import type { BackBlock, SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PaperKind } from '@/passkit/template/paper-schema.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { useWizard, WizardDialog } from '../../../ui/index.ts';
import { useDesignerMaybe } from './context.tsx';
import { PrintBack } from './print-back.tsx';
import { PrintColours } from './print-colours.tsx';
import { usePrintDesign } from './print-design-api.ts';
import type { PrintLook } from './print-look.ts';
import { PrintOptions } from './print-options.tsx';
import { PrintScene } from './print-scene.tsx';
import { PrintSlots } from './print-slots.tsx';
import { PrintArtSection } from './section-print-art.tsx';

type Dict = Record<string, unknown>;

const STEPS = (['content', 'colours', 'images', 'back', 'options'] as const).map((id) => ({
  id,
  title: COPY.step[id],
}));

/** The customiser: slots, colours, images, back and options. Every change saves at once. */
export function PrintCustomise({
  open,
  onOpenChange,
  orgId,
  size,
  paper,
  look,
  kind,
  card,
  hasBrand,
  onEdit,
  onSlot,
  onBack,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string | undefined;
  size: PaperSize;
  paper: Dict;
  look: PrintLook;
  kind: PaperKind;
  card: boolean;
  hasBrand: boolean;
  onEdit: (patch: PaperPatch) => void;
  onSlot: (slot: string, edit: SlotEdit | null) => void;
  onBack: (blocks: BackBlock[]) => void;
}) {
  const designId = typeof paper.design === 'string' ? paper.design : undefined;
  const detail = usePrintDesign(orgId, designId, size).data;
  const wizard = useWizard({
    steps: STEPS,
    errors: {},
    fieldStep: {},
    mode: 'edit',
    open,
    onFinish: () => onOpenChange(false),
  });
  const slots = ((paper.custom as Dict | undefined)?.slots ?? {}) as Record<string, SlotEdit>;
  const blocks = (Array.isArray(paper.back) ? paper.back : []) as BackBlock[];
  const inDialog = Boolean(useDesignerMaybe());
  const body = {
    content: <PrintSlots slots={detail?.slots ?? []} edits={slots} onEdit={onSlot} />,
    colours: (
      <PrintColours
        palette={paper.palette}
        look={look}
        hasBrand={hasBrand}
        onPick={(p) => onEdit({ palette: p })}
      />
    ),
    images: inDialog ? <PrintArtSection /> : null,
    back: <PrintBack blocks={blocks} onChange={onBack} />,
    options: <PrintOptions paper={paper} detail={detail} kind={kind} card={card} onEdit={onEdit} />,
  } as const;
  return (
    <WizardDialog
      open={open}
      onOpenChange={onOpenChange}
      title={COPY.customise}
      wizard={wizard}
      finishLabel={COPY.done}
    >
      <div className="flex flex-col gap-4">
        {designId ? (
          <div className="mx-auto w-full max-w-xs">
            <PrintScene designId={designId} size={size} look={look} label={COPY.preview} />
          </div>
        ) : null}
        {body[wizard.id]}
      </div>
    </WizardDialog>
  );
}
