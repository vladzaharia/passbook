import { useEffect, useMemo, useState } from 'react';
import { type BarcodeDrawing, parseBarcodeSvg } from '../../shared/barcode-drawing.ts';
import type { BarcodeView } from '../../shared/pass-view/index.ts';
import { getBarcodeEngine, loadBarcodeEngine, type ToSvg } from './barcode-engine.ts';

export type { BarcodeDrawing } from '../../shared/barcode-drawing.ts';
export { parseBarcodeSvg } from '../../shared/barcode-drawing.ts';

const LINEAR = new Set(['code128', 'code39', 'ean13', 'interleaved2of5', 'rationalizedCodabar']);

export function drawBarcode(
  toSvg: ToSvg,
  b: Pick<BarcodeView, 'bcid' | 'message'>,
): BarcodeDrawing | undefined {
  try {
    const svg = toSvg({
      bcid: b.bcid,
      text: b.message,
      paddingwidth: 0,
      paddingheight: 0,
      ...(LINEAR.has(b.bcid) ? { height: 12 } : {}),
    });
    return parseBarcodeSvg(svg);
  } catch {
    // Bad data for the symbology (e.g. EAN-13 length): the caller shows a text fallback.
    return undefined;
  }
}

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

export function BarcodeSvg({ barcode }: { barcode: BarcodeView }) {
  const [engine, setEngine] = useState<ToSvg | undefined>(getBarcodeEngine);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (engine) return;
    let live = true;
    loadBarcodeEngine().then(
      (e) => live && setEngine(() => e),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [engine]);
  const { bcid, message } = barcode;
  const drawn = useMemo(
    () => (engine ? drawBarcode(engine, { bcid, message }) : undefined),
    [engine, bcid, message],
  );
  const loading = !engine && !failed;
  const name = NAMES[barcode.bcid] ?? barcode.bcid;
  return (
    <figure className="pc-barcode" data-square={barcode.square} data-format={barcode.bcid}>
      {drawn ? (
        <svg
          className="pc-barcode-svg"
          viewBox={drawn.viewBox}
          role="img"
          aria-label={`${name} barcode, approximate rendering`}
          preserveAspectRatio="xMidYMid meet"
          shapeRendering="crispEdges"
        >
          {drawn.paths.map((p) => (
            <path
              key={p.d}
              d={p.d}
              {...(p.strokeWidth
                ? { fill: 'none', stroke: 'currentColor', strokeWidth: p.strokeWidth }
                : {
                    fill: 'currentColor',
                    ...(p.fillRule ? { fillRule: 'evenodd' as const } : {}),
                  })}
            />
          ))}
        </svg>
      ) : loading ? (
        <div className="pc-barcode-svg pc-barcode-pending" aria-busy="true" />
      ) : (
        <p className="pc-barcode-error" role="img" aria-label={`${name} barcode unavailable`}>
          {name} barcode unavailable
        </p>
      )}
      <figcaption className="pc-barcode-caption">
        {barcode.altText ? <span>{barcode.altText}</span> : null}
        <span className="pc-sr">Approximate preview, not for scanning.</span>
      </figcaption>
    </figure>
  );
}
