import { useState } from 'react';
import type { BackBlock, SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PaperKind } from '@/passkit/template/paper-schema.ts';
import { PAPER_SIZES, type PaperSize, stockOf } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { STOCK_LABEL } from '@/shared/copy/print-stock.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { Button, SegmentedControl } from '../../../ui/index.ts';
import { useDesignerMaybe } from './context.tsx';
import { useOrgBrand } from './org-brand.ts';
import { PrintCustomise } from './print-customise.tsx';
import { PrintDesignPicker } from './print-designs.tsx';
import { printLook } from './print-look.ts';

type Dict = Record<string, unknown>;

/** Stock choice, the design picker and the customiser: the print design controls of the Paper tab. */
export function PrintSection({
  orgId,
  templateId,
  size,
  paper,
  passJson,
  kind,
  onEdit,
  onSize,
}: {
  orgId: string | undefined;
  templateId: string | undefined;
  size: PaperSize;
  paper: Dict;
  passJson: Dict | null | undefined;
  kind: PaperKind;
  onEdit: (patch: PaperPatch) => void;
  /** A stock change moves to that stock's first size. */
  onSize: (size: PaperSize) => void;
}) {
  const [open, setOpen] = useState(false);
  const designer = useDesignerMaybe();
  const brand = useOrgBrand(orgId);
  const look = printLook(paper, passJson, brand.colors);
  const stock = stockOf(size);
  return (
    <div className="flex w-full flex-col gap-3" data-testid="print-section">
      <SegmentedControl
        label={COPY.stock}
        value={stock}
        options={(['paper', 'card'] as const).map((s) => ({ value: s, label: STOCK_LABEL[s] }))}
        onValueChange={(s) => {
          const first = PAPER_SIZES.find((z) => stockOf(z) === s);
          if (first && s !== stock) onSize(first);
        }}
      />
      <PrintDesignPicker
        orgId={orgId}
        templateId={templateId}
        size={size}
        current={typeof paper.design === 'string' ? paper.design : undefined}
        look={look}
        onPick={(design) => onEdit({ design })}
      />
      <Button variant="outline" className="self-start" onClick={() => setOpen(true)}>
        {COPY.customise}
      </Button>
      {open ? (
        <PrintCustomise
          open={open}
          onOpenChange={setOpen}
          orgId={orgId}
          size={size}
          paper={paper}
          look={look}
          kind={kind}
          card={stock === 'card'}
          hasBrand={Boolean(brand.colors)}
          onEdit={onEdit}
          onSlot={(slot, edit: SlotEdit | null) =>
            designer?.edit({ op: 'paper-slot', slot, edit }, 'paper')
          }
          onBack={(blocks: BackBlock[]) => designer?.edit({ op: 'paper-back', blocks }, 'paper')}
        />
      ) : null}
    </div>
  );
}
