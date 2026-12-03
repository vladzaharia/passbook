import { useCallback, useMemo, useState } from 'react';
import { holderClassOf, resolvePaper, supportsCode128 } from '@/passkit/template/paper.ts';
import type { SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import type { PrintDesignDetail } from '@/shared/contracts/print-designs.ts';
import type { OpContext } from '@/shared/designer-ops/apply.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { useDesigner } from './context.tsx';
import { useOrgBrand } from './org-brand.ts';
import { PrintCustomise } from './print-customise.tsx';
import type { Found } from './print-issues.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintFixedSection, PrintOutlineTop } from './print-outline-top.tsx';
import { useDisclosures } from './print-reveal.ts';
import type { Manifest } from './scan/scan-fields.tsx';
import { issueTarget } from './targets.ts';

type Dict = Record<string, unknown>;

/**
 * What the print outline shows above the regions: the Design row with its disclosures, the Fixed
 * group, and the Choose design wizard that Change opens.
 */
export function usePrintTop({
  orgId,
  templateId,
  detail,
  designId,
  size,
  paper,
  look,
  card,
  tick,
  bump,
}: {
  orgId: string | undefined;
  templateId: string;
  detail: PrintDesignDetail | undefined;
  designId: string | undefined;
  size: PaperSize;
  paper: Dict;
  look: PrintLook;
  card: boolean;
  /** Bumped on each pick from an issue. */
  tick: number;
  bump: () => void;
}) {
  const { doc, edit, readOnly, state, select } = useDesigner();
  const brand = useOrgBrand(orgId);
  const [choosing, setChoosing] = useState(false);
  const disclosures = useDisclosures(state.select, tick);
  const manifest = doc.manifest as unknown as Manifest;
  const saved = useMemo(() => resolvePaper(doc.manifest.paper), [doc.manifest.paper]);
  const onEdit = useCallback(
    (patch: PaperPatch, ctx?: OpContext) => edit({ op: 'paper', patch }, 'paper', ctx),
    [edit],
  );
  const onSize = useCallback(
    (to: PaperSize) =>
      onEdit({
        size: to,
        ...(saved.barcode === 'code128' && !supportsCode128(to) ? { barcode: 'qr' as const } : {}),
      }),
    [onEdit, saved.barcode],
  );
  const offered = new Set((detail?.slots ?? []).map((x) => x.id));
  const edits = Object.fromEntries(
    Object.entries(
      ((paper.custom as Dict | undefined)?.slots ?? {}) as Record<string, SlotEdit>,
    ).filter(([id]) => offered.has(id)),
  );
  return {
    top: (
      <PrintOutlineTop
        designId={designId}
        detail={detail}
        size={size}
        paper={paper}
        saved={saved}
        kind={saved.kind ?? holderClassOf(manifest as unknown as Dict)}
        look={look}
        card={card}
        hasBrand={Boolean(brand.colors)}
        readOnly={readOnly}
        disclosures={disclosures}
        onChange={() => setChoosing(true)}
        onEdit={onEdit}
      />
    ),
    fixed: (face: 'front' | 'back') => (
      <PrintFixedSection
        detail={detail}
        face={face}
        edits={edits}
        disclosures={disclosures}
        onEdit={(slot, next) => edit({ op: 'paper-slot', slot, edit: next }, 'paper')}
      />
    ),
    wizard: choosing ? (
      <PrintCustomise
        open
        onOpenChange={setChoosing}
        orgId={orgId}
        templateId={templateId}
        size={size}
        paper={paper}
        manifest={doc.manifest as Dict}
        passJson={doc.passJson as Dict}
        look={look}
        card={card}
        onEdit={onEdit}
        onSize={onSize}
      />
    ) : null,
    /** An issue about the design, a fixed slot or a setting: show its row. */
    reveal: (issue: Found) => {
      const to = issueTarget(issue, doc);
      if (to?.section !== 'print-design') return;
      select(to);
      bump();
    },
  };
}
