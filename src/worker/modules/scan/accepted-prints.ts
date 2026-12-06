import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import { holderMayPrint, resolvePaper, withKind } from '../../../passkit/template/paper.ts';
import { bestImage, imageSlots } from '../../../passkit/template/paper-assets.ts';
import { paperContent } from '../../../passkit/template/paper-content-static.ts';
import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { PassJson } from '../../../passkit/types.ts';
import type { BrandMark } from '../../../shared/contracts/orgs.ts';
import type { AcceptedTicket } from '../../../shared/contracts/scan-accepted.ts';
import { drawPaperCode } from '../../../shared/paper-drawing.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { specDesignOf } from '../prints/pdf-spec-design.ts';
import { PREVIEW_SCAN_CODE } from '../templates/build-check.ts';

export interface AcceptedPrint {
  kind: 'card' | 'paper';
  ticket: AcceptedTicket;
}

/**
 * The template's Card or Paper sample ticket, built the way a real one is (`prints/paper.ts`) from the
 * sample personalisation. The words use the preview scan code and the drawn code is the demo print
 * code, so nothing on it can open a pass. Null when the template has no print design.
 */
export function printOf(
  template: ResolvedTemplate,
  passJson: PassJson,
  orgTimeZone: string,
  mark: BrandMark,
  imageUrl: (name: string) => string,
): AcceptedPrint | null {
  const base = resolvePaper(template.manifest.paper);
  if (!specDesignOf(base)) return null;
  const content = paperContent({
    passJson,
    manifest: template.manifest,
    personalization: template.manifest.sample,
    scanCode: PREVIEW_SCAN_CODE,
    design: base,
    images: imageSlots(template.assets),
    orgTimeZone,
  });
  const design = { ...withKind(base, content.kind), holder: holderMayPrint(template.manifest) };
  const logo = bestImage(template.assets, 'logo');
  const art = content.art ? bestImage(template.assets, content.art) : undefined;
  const drawing = drawPaperCode(toSvg, design.barcode, DEMO_PRINT_CODE);
  return {
    kind: isCard(formatOf(base.size)) ? 'card' : 'paper',
    ticket: {
      content: content as unknown as AcceptedTicket['content'],
      design,
      code: DEMO_PRINT_CODE,
      ...(drawing ? { drawing: drawing as unknown as Record<string, unknown> } : {}),
      mark,
      ...(logo || art
        ? {
            assets: {
              ...(logo ? { logo: imageUrl(logo) } : {}),
              ...(art ? { art: imageUrl(art) } : {}),
            },
          }
        : {}),
    },
  };
}
