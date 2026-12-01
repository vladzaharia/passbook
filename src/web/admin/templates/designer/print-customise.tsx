import type { PaperDesign, PaperKind } from '@/passkit/template/paper.ts';
import type { BackBlock, SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { useWizard, WizardDialog } from '../../../ui/index.ts';
import { useDesignerMaybe } from './context.tsx';
import { PrintBack } from './print-back.tsx';
import { PrintColours } from './print-colours.tsx';
import { usePrintDesign } from './print-design-api.ts';
import { PrintDesignPicker } from './print-designs.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintBasics, PrintTexts } from './print-more.tsx';
import { PrintOptions } from './print-options.tsx';
import { PrintReview, type PrintStep } from './print-review.tsx';
import { PrintScene } from './print-scene.tsx';
import { PrintSlots } from './print-slots.tsx';
import { PrintArtSection } from './section-print-art.tsx';

type Dict = Record<string, unknown>;

const STEPS = (['design', 'options', 'slots', 'colours', 'back', 'review'] as const).map((id) => ({
  id,
  title: COPY.step[id],
  heading: COPY.heading[id],
}));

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
          <PrintScene
            designId={designId}
            size={size}
            look={look}
            face={face}
            label={`${COPY.preview}: ${COPY.face[face === 0 ? 'front' : 'back']}`}
          />
        </div>
      ))}
    </div>
  );
}

/** The customiser as the shared wizard: design, options, content, colours and art, back, review. */
export function PrintCustomise({
  open,
  onOpenChange,
  orgId,
  templateId,
  size,
  paper,
  saved,
  manifest,
  passJson,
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
  templateId: string | undefined;
  size: PaperSize;
  paper: Dict;
  saved: PaperDesign;
  manifest: Dict;
  passJson: Dict | null | undefined;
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
  const wizard = useWizard<PrintStep>({
    steps: STEPS,
    errors: {},
    fieldStep: {},
    mode: 'edit',
    open,
    onFinish: () => onOpenChange(false),
  });
  const allEdits = ((paper.custom as Dict | undefined)?.slots ?? {}) as Record<string, SlotEdit>;
  // Edits for slots this design does not draw are left out: they do not count and do not show.
  const offered = new Set((detail?.slots ?? []).map((x) => x.id));
  const slots = Object.fromEntries(Object.entries(allEdits).filter(([id]) => offered.has(id)));
  const blocks = (Array.isArray(paper.back) ? paper.back : []) as BackBlock[];
  const inDialog = Boolean(useDesignerMaybe());
  const body = {
    design: (
      <PrintDesignPicker
        orgId={orgId}
        templateId={templateId}
        size={size}
        current={designId}
        look={look}
        onPick={(design) => onEdit({ design })}
      />
    ),
    options: (
      <div className="flex flex-col gap-4">
        <PrintOptions paper={paper} detail={detail} kind={kind} card={card} onEdit={onEdit} />
        <PrintBasics saved={saved} kind={kind} onEdit={onEdit} />
      </div>
    ),
    slots: (
      <div className="flex flex-col gap-4">
        <PrintTexts saved={saved} onEdit={onEdit} />
        <PrintSlots slots={detail?.slots ?? []} edits={slots} onEdit={onSlot} />
      </div>
    ),
    colours: (
      <div className="flex flex-col gap-4">
        <PrintColours
          palette={paper.palette}
          look={look}
          hasBrand={hasBrand}
          onPick={(p) => onEdit({ palette: p })}
        />
        {inDialog ? <PrintArtSection /> : null}
      </div>
    ),
    back: <PrintBack blocks={blocks} onChange={onBack} />,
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
    <WizardDialog
      open={open}
      onOpenChange={onOpenChange}
      title={COPY.customise}
      wizard={wizard}
      finishLabel={COPY.done}
    >
      <div className="flex flex-col gap-4 @[34rem]:flex-row @[34rem]:gap-6 @[43.5rem]:h-[36rem] @[43.5rem]:overflow-y-auto">
        {designId ? <Preview designId={designId} size={size} look={look} card={card} /> : null}
        <div className="min-w-0 flex-1">{body[wizard.id]}</div>
      </div>
    </WizardDialog>
  );
}
