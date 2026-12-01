import { useMemo, useState } from 'react';
import type { PaperDesign, PaperKind } from '@/passkit/template/paper.ts';
import type { BackBlock, SlotEdit } from '@/passkit/template/paper-extras.ts';
import { PAPER_SIZES, type PaperSize, stockOf } from '@/passkit/template/paper-sizes.ts';
import { PRINT_COPY } from '@/shared/copy/print.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { STOCK_LABEL } from '@/shared/copy/print-stock.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { Button, SegmentedControl } from '../../../ui/index.ts';
import { StateView } from '../../../ui/state-view.tsx';
import { useDesignerMaybe } from './context.tsx';
import { useOrgBrand } from './org-brand.ts';
import { PrintCustomise } from './print-customise.tsx';
import { usePrintDesigns } from './print-design-api.ts';
import { PrintDesignPicker } from './print-designs.tsx';
import { PrintIssues } from './print-issues.tsx';
import { printLook } from './print-look.ts';
import { PrintSampleButton } from './print-sample.tsx';

type Dict = Record<string, unknown>;

/**
 * The print controls of the Paper tab: stock, the design picker, the customiser and a sample PDF.
 * With no designs in the catalogue it is one line.
 */
export function PrintSection({
  orgId,
  templateId,
  size,
  saved,
  manifest,
  passJson,
  kind,
  onEdit,
  onSize,
}: {
  orgId: string | undefined;
  templateId: string | undefined;
  size: PaperSize;
  /** The resolved `paper` block. */
  saved: PaperDesign;
  manifest: Dict;
  passJson: Dict | null | undefined;
  kind: PaperKind;
  onEdit: (patch: PaperPatch) => void;
  /** A stock change moves to that stock's first size. */
  onSize: (size: PaperSize) => void;
}) {
  const [open, setOpen] = useState(false);
  const designer = useDesignerMaybe();
  const brand = useOrgBrand(orgId);
  const paper = useMemo(() => (manifest.paper ?? {}) as Dict, [manifest.paper]);
  const lookups = useMemo(() => (manifest.lookups ?? {}) as Dict, [manifest.lookups]);
  const look = useMemo(
    () => printLook(paper, passJson, brand.colors, lookups),
    [paper, passJson, brand.colors, lookups],
  );
  const list = usePrintDesigns(orgId, templateId, size);
  const stock = stockOf(size);
  const design = typeof paper.design === 'string' ? paper.design : undefined;
  if (list.data?.total === 0) return <StateView size="inline" art="stub" title={COPY.noDesigns} />;
  const ready = list.data !== undefined && list.data.designs.length > 0;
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
        current={design}
        look={look}
        onPick={(id) => onEdit({ design: id })}
      />
      <PrintIssues manifest={manifest} passJson={passJson} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={!ready} onClick={() => setOpen(true)}>
          {COPY.customise}
        </Button>
        <PrintSampleButton orgId={orgId} design={design} size={size} look={look} paper={paper} />
        <Button variant="ghost" onClick={() => onEdit(null)}>
          {PRINT_COPY.useDerived}
        </Button>
      </div>
      {open ? (
        <PrintCustomise
          open={open}
          onOpenChange={setOpen}
          orgId={orgId}
          templateId={templateId}
          size={size}
          paper={paper}
          saved={saved}
          manifest={manifest}
          passJson={passJson}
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
