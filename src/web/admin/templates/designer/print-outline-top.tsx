import { type ReactNode, useId } from 'react';
import { BRAND as PASSPRINT } from '@/generated/brand-marks/passprint.ts';
import type { PaperDesign, PaperKind } from '@/passkit/template/paper.ts';
import type { SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import type { PrintDesignDetail } from '@/shared/contracts/print-designs.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { BrandLockup } from '../../../ui/brand-mark.tsx';
import { Button } from '../../../ui/index.ts';
import { PrintColours } from './print-colours.tsx';
import { PrintThumb } from './print-designs.tsx';
import { PrintFixed } from './print-fixed.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintBasics, PrintTexts } from './print-more.tsx';
import { PrintOptions } from './print-options.tsx';
import { PrintArtSection } from './section-print-art.tsx';
import { OutlineSection } from './shared/outline/outline-ui.tsx';

type Dict = Record<string, unknown>;

export type DisclosureId = 'colours' | 'images' | 'options' | 'fixed';

/** The disclosures open now: the Fixed group starts open, the rest closed. */
export interface Disclosures {
  open: ReadonlySet<string>;
  toggle: (id: DisclosureId) => void;
}

/** The design as a row: what is drawn, its name, and the way to change it. */
function DesignRow({
  designId,
  name,
  size,
  look,
  readOnly,
  onChange,
}: {
  designId: string | undefined;
  name: string | undefined;
  size: PaperSize;
  look: PrintLook;
  readOnly: boolean;
  onChange: () => void;
}) {
  const label = useId();
  return (
    <li className="dz-section" data-testid="print-design-row">
      <div className="flex min-h-14 items-center gap-3 px-3 py-2">
        {designId ? (
          <span className="w-12 shrink-0">
            <PrintThumb design={{ id: designId, name: name ?? designId }} size={size} look={look} />
          </span>
        ) : null}
        <span
          id={label}
          data-target="print-design:design"
          tabIndex={-1}
          className="min-w-0 flex-1 truncate text-sm font-semibold text-fg-strong"
        >
          {name ?? COPY.none}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={readOnly}
          aria-describedby={label}
          onClick={onChange}
        >
          {COPY.change}
        </Button>
      </div>
    </li>
  );
}

/** The Design row and the Colours, Images and Options disclosures, above the Fixed group and the regions. */
export function PrintOutlineTop({
  designId,
  detail,
  size,
  paper,
  saved,
  kind,
  look,
  card,
  hasBrand,
  readOnly,
  disclosures,
  onChange,
  onEdit,
}: {
  designId: string | undefined;
  detail: PrintDesignDetail | undefined;
  size: PaperSize;
  paper: Dict;
  /** The resolved `paper` block. */
  saved: PaperDesign;
  kind: PaperKind;
  look: PrintLook;
  card: boolean;
  hasBrand: boolean;
  readOnly: boolean;
  disclosures: Disclosures;
  /** Opens Choose design. */
  onChange: () => void;
  onEdit: (patch: PaperPatch) => void;
}) {
  const section = (id: Exclude<DisclosureId, 'fixed'>, children: ReactNode) => (
    <OutlineSection
      title={COPY.section[id]}
      id={id}
      open={disclosures.open.has(id)}
      onClick={() => disclosures.toggle(id)}
    >
      {children}
    </OutlineSection>
  );
  return (
    <div className="grid gap-3">
      <BrandLockup brand={PASSPRINT} size={24} />
      <ul className="m-0 grid list-none gap-2 p-0" aria-label={COPY.section.design}>
        <DesignRow
          designId={designId}
          name={detail?.name}
          size={size}
          look={look}
          readOnly={readOnly}
          onChange={onChange}
        />
        {section(
          'colours',
          <PrintColours
            palette={paper.palette}
            look={look}
            hasBrand={hasBrand}
            onPick={(p) => onEdit({ palette: p })}
          />,
        )}
        {section('images', <PrintArtSection flat />)}
        {section(
          'options',
          <div className="flex flex-col gap-3">
            <PrintOptions paper={paper} detail={detail} kind={kind} card={card} onEdit={onEdit} />
            <PrintBasics saved={saved} kind={kind} onEdit={onEdit} />
            {detail && Object.keys(detail.regionFaces ?? {}).length === 0 ? (
              <PrintTexts saved={saved} onEdit={onEdit} />
            ) : null}
          </div>,
        )}
      </ul>
    </div>
  );
}

/** The face's fixed slots as one outline section, in the order the design gives them. */
export function PrintFixedSection({
  detail,
  face,
  edits,
  disclosures,
  onEdit,
}: {
  detail: PrintDesignDetail | undefined;
  face: 'front' | 'back';
  edits: Readonly<Record<string, SlotEdit>>;
  disclosures: Disclosures;
  onEdit: (slot: string, next: SlotEdit | null) => void;
}) {
  return (
    <OutlineSection
      title={COPY.section.fixed}
      id="fixed"
      open={disclosures.open.has('fixed')}
      onClick={() => disclosures.toggle('fixed')}
    >
      <PrintFixed slots={detail?.slots ?? []} face={face} edits={edits} onEdit={onEdit} />
    </OutlineSection>
  );
}
