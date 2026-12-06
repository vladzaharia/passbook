import { renderToStaticMarkup } from 'react-dom/server';
import { HOLDER_COPY } from '../../shared/copy/holder.ts';
import { toSvg } from '../../shared/pass-view/barcode-svg.ts';
import { type BarcodeDrawing, parseBarcodeSvg } from '../../web/pass-card/barcode.tsx';
import type { PresentationBarcode } from '../modules/public/presentation.ts';
import { LiveCodeLockup } from '../../web/ui/live-code-mark.tsx';
import { LIVE_PLATE_WORDS, LivePlate } from './live-plate.tsx';
import { encodePresentationText } from './presentation-encoding.ts';

const LINEAR: Record<string, true> = {
  code128: true,
  code39: true,
  ean13: true,
  interleaved2of5: true,
  rationalizedCodabar: true,
};
const NAMES: Record<string, string> = {
  qrcode: 'QR',
  pdf417: 'PDF417',
  azteccode: 'Aztec',
  code128: 'Code 128',
  code39: 'Code 39',
  ean13: 'EAN-13',
  interleaved2of5: 'ITF',
  rationalizedCodabar: 'Codabar',
};

/** A dedicated, high-contrast drawing; the pass-card drawing remains a preview. */
export function PresentationCode({
  barcode,
  orgName,
  rolling = false,
  label,
}: {
  barcode: PresentationBarcode | null;
  orgName: string;
  rolling?: boolean;
  label?: string;
}) {
  const text = barcode ? encodePresentationText(barcode.message, barcode.encoding) : null;
  let drawing: BarcodeDrawing | undefined;
  if (barcode && text !== null) {
    try {
      drawing = parseBarcodeSvg(
        toSvg({
          bcid: barcode.bcid,
          text,
          binarytext: true,
          paddingwidth: 0,
          paddingheight: 0,
          ...(LINEAR[barcode.bcid] ? { height: 22 } : {}),
        }),
      );
    } catch {
      // The stored message cannot be represented by its declared symbology.
    }
  }
  if (!barcode && rolling) {
    // `/p/live.js` fills the slot with the live drawing and keeps the cue; without it the placeholder stays.
    return (
      <figure
        className="live-figure"
        data-live=""
        data-state="waiting"
        data-text-waiting=""
        data-text-live={LIVE_PLATE_WORDS.live}
        data-text-stale={LIVE_PLATE_WORDS.stale}
        data-text-reconnecting={LIVE_PLATE_WORDS.reconnecting}
        data-text-offline={LIVE_PLATE_WORDS.offline}
        data-note-waiting={HOLDER_COPY.needsConnection}
        data-note-live=""
        data-note-stale={HOLDER_COPY.needsConnection}
      >
        <div className="presentation-code presentation-live" data-square="true">
          <img data-live-img="" alt={HOLDER_COPY.passCode} hidden />
          <p className="presentation-unavailable" data-live-note="">
            {HOLDER_COPY.needsConnection}
          </p>
        </div>
        <LivePlate />
        <p className="live-brand" data-live-brand="">
          <LiveCodeLockup size={24} scheme="light" decorative />
        </p>
      </figure>
    );
  }
  if (!barcode || !drawing) {
    return (
      <div className="presentation-unavailable" role="status">
        <p>
          <b>{HOLDER_COPY.presentUnavailable}.</b> {HOLDER_COPY.presentUnavailableLine(orgName)}
        </p>
      </div>
    );
  }
  const name = NAMES[barcode.bcid] ?? 'Pass';
  return (
    <figure className="presentation-figure" data-format={barcode.bcid}>
      <div className="presentation-code" data-square={barcode.square}>
        <svg
          viewBox={drawing.viewBox}
          role="img"
          aria-label={label ?? `${name} presentation barcode`}
          preserveAspectRatio="xMidYMid meet"
          shapeRendering="crispEdges"
        >
          {drawing.paths.map((path) => (
            <path
              key={path.d}
              d={path.d}
              {...(path.strokeWidth
                ? { fill: 'none', stroke: 'currentColor', strokeWidth: path.strokeWidth }
                : {
                    fill: 'currentColor',
                    ...(path.fillRule ? { fillRule: 'evenodd' as const } : {}),
                  })}
            />
          ))}
        </svg>
      </div>
    </figure>
  );
}

/** The drawing of `PresentationCode` alone, for a live code fetched by the page: no text, no title. Null when the symbology cannot hold the message. */
export function presentationCodeSvg(barcode: PresentationBarcode): string | null {
  const html = renderToStaticMarkup(
    <PresentationCode barcode={barcode} orgName="" label={HOLDER_COPY.passCode} />,
  );
  const svg = /<svg[\s\S]*<\/svg>/.exec(html)?.[0];
  // Standalone SVG (image or data URL) renders blank without the namespace.
  return svg ? svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ') : null;
}
