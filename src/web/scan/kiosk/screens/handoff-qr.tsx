import { useEffect, useState } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import '../../../pass-card/barcode-loader.ts';
import {
  getBarcodeEngine,
  loadBarcodeEngine,
  type ToSvg,
} from '../../../pass-card/barcode-engine.ts';
import { qrDataUri } from '../../../ui/qr-tile.tsx';

/** The handoff code on a white tile. The encoder loads on first use, so it stays out of the scan entry. */
export function HandoffQr({ url }: { url: string }) {
  const [engine, setEngine] = useState<ToSvg | undefined>(getBarcodeEngine);
  useEffect(() => {
    if (engine) return;
    let live = true;
    loadBarcodeEngine().then(
      (e) => live && setEngine(() => e),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [engine]);
  return (
    <span className="khand-qr" data-keep="code" data-ready={engine ? '' : undefined}>
      {engine ? (
        <img src={qrDataUri(engine, url)} alt={KIOSK_COPY.handoff.scanToAdd} />
      ) : (
        <span role="img" aria-busy="true" aria-label={KIOSK_COPY.handoff.scanToAdd} />
      )}
    </span>
  );
}
