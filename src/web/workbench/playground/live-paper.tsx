import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { resolvePaper } from '@/passkit/template/paper.ts';
import { bestImage, imageSlots } from '@/passkit/template/paper-assets.ts';
import { paperContent } from '@/passkit/template/paper-content.ts';
import { withRegionSize } from '@/passkit/template/paper-region.ts';
import type { PassJson, TemplateManifest } from '@/passkit/types.ts';
import { useNeededDesigns } from '@/web/admin/templates/designer/print-design-load.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { DEMO_QUAD_CODE } from '../../../shared/quad-code.ts';
import { specDesignIn, specScene } from '../../../worker/modules/prints/pdf-spec-scene.ts';
import type { PreviewSource } from '../../channel-previews/types.ts';
import { localZone } from '../../lib/timezones.ts';
import { PAPER_CSS } from '../../paper/css.ts';
import { drawPaperCode, type PaperDrawing } from '../../paper/drawing.ts';
import { PRINT_FONT_CSS } from '../../paper/scene-fonts.ts';
import { SceneSvg } from '../../paper/scene-svg.tsx';
import { PaperTicket } from '../../paper/ticket.tsx';
import { usePaperCss } from '../../paper/use-paper-css.ts';
import { usePrintFonts } from '../../paper/use-print-fonts.ts';
import { assetUrlMap } from '../../pass-card/assets.ts';
import { loadBarcodeEngine } from '../../pass-card/barcode-engine.ts';
import { Skel } from './skel.tsx';

const DesignFailed = lazy(() =>
  import('@/web/admin/templates/designer/print-design-pending.tsx').then((m) => ({
    default: m.DesignFailed,
  })),
);

const SAMPLE_CODE = DEMO_PRINT_CODE;
const NO_SECRETS = {
  scanCodeDigest: null,
  serial: '',
  authToken: '',
  downloadToken: '',
  webServiceUrl: '',
};
const PLACEHOLDER = { id: '', bytes: new Uint8Array(0) };

/**
 * Signed in, the sheet draws in the browser from the edited pass. A paper design of the print
 * registry goes through the engine and the SVG pen, as on the print page; any other is the same
 * PaperTicket the print page uses.
 */
export default function LivePaper({ source }: { source: PreviewSource }) {
  const inline = usePaperCss();
  const [drawing, setDrawing] = useState<PaperDrawing | undefined | null>(null);
  const manifest = useMemo(
    () => ({ ...source.manifest, sample: source.input }) as unknown as TemplateManifest,
    [source.manifest, source.input],
  );
  // No org here: the developer's own zone stands in, so a US developer previews on Letter.
  const zone = source.timeZone ?? localZone();
  const design = useMemo(
    () => withRegionSize(resolvePaper(manifest.paper), zone),
    [manifest, zone],
  );
  useEffect(() => {
    let live = true;
    loadBarcodeEngine().then(
      (toSvg) => live && setDrawing(drawPaperCode(toSvg, design.barcode, SAMPLE_CODE)),
      () => live && setDrawing(undefined),
    );
    return () => {
      live = false;
    };
  }, [design.barcode]);
  const needed = useNeededDesigns(design);
  const content = useMemo(() => {
    if (!needed.settled || needed.failed) return undefined;
    try {
      return paperContent({
        designs: needed.designs,
        passJson: source.passJson as unknown as PassJson,
        manifest,
        personalization: source.input,
        design,
        holderName: 'Sample holder',
        orgTimeZone: zone,
        images: imageSlots(source.assets),
      });
    } catch {
      return null;
    }
  }, [source, manifest, design, zone, needed]);
  const fonts = usePrintFonts();
  const spec = useMemo(() => {
    const named = specDesignIn(design, needed.designs);
    if (!named || !content) return null;
    try {
      const made = specScene(
        NO_SECRETS,
        {
          design,
          content,
          code: SAMPLE_CODE,
          quad: DEMO_QUAD_CODE,
          mode: 'test',
          mark: 'full',
          secrets: { scanCode: null, barcodeMessages: [] },
          images: {
            ...(bestImage(source.assets, 'logo') ? { logo: PLACEHOLDER } : {}),
            ...(content.art && bestImage(source.assets, content.art) ? { art: PLACEHOLDER } : {}),
          },
        },
        named,
        zone,
      );
      return 'scene' in made ? made.scene : null;
    } catch {
      // The engine cannot draw this one: the preview falls back to the ticket, as the PDF does.
      return null;
    }
  }, [design, content, source.assets, zone, needed.designs]);
  if (needed.failed)
    return (
      <Suspense fallback={null}>
        <DesignFailed retry={needed.retry} />
      </Suspense>
    );
  if (content === undefined) return <Skel ratio="210/297" />;
  if (!content)
    return (
      <p role="alert" className="pg-bad">
        This ticket cannot be previewed.
      </p>
    );
  const urls = assetUrlMap(source.assetBaseUrl, source.assetNames);
  const logo = bestImage(source.assets, 'logo');
  const art = content.art ? bestImage(source.assets, content.art) : undefined;
  if (spec) {
    const images: Record<string, string> = {};
    if (logo && urls[logo]) images.logo = urls[logo];
    if (art && urls[art]) images.art = urls[art];
    return (
      <div className="pg-paper" data-scene>
        {fonts.inline ? <style>{PRINT_FONT_CSS}</style> : null}
        {spec.pages.map((p, i) => (
          <SceneSvg key={p.face} scene={spec} page={i} images={images} label="Ticket preview" />
        ))}
      </div>
    );
  }
  if (drawing === null) return <Skel ratio="210/297" />;
  return (
    <div className="pg-paper">
      {inline ? <style>{PAPER_CSS}</style> : null}
      <PaperTicket
        content={content}
        design={design}
        quad={DEMO_QUAD_CODE}
        mark="full"
        drawing={drawing}
        testBand
        assets={{ logo: logo ? urls[logo] : undefined, art: art ? urls[art] : undefined }}
      />
    </div>
  );
}
