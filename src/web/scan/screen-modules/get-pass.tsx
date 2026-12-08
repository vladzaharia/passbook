import { useEffect, useState } from 'react';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { getBarcodeEngine, loadBarcodeEngine, type ToSvg } from '../../pass-card/barcode-engine.ts';
import { qrDataUri } from '../../ui/qr-tile.tsx';
import { InfoLine } from './info-line.tsx';
import type { ModuleSize } from './types.ts';

export interface GetPassProps {
  /** The org's static join or pass page link. Never a holder capability URL. Blank renders nothing. */
  url: string;
  size?: ModuleSize;
  className?: string;
}

/** M5. A QR to the org's pass page with one line. Blank link renders nothing. */
export function GetPass({ url, size = 'M', className }: GetPassProps) {
  const [engine, setEngine] = useState<ToSvg | undefined>(getBarcodeEngine);
  const link = url.trim();
  useEffect(() => {
    if (engine || !link) return;
    let live = true;
    loadBarcodeEngine().then(
      (e) => live && setEngine(() => e),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [engine, link]);
  if (!link) return null;
  return (
    <InfoLine
      lead={
        <span className="sm-qr">
          {engine ? <img src={qrDataUri(engine, link)} alt={CUSTOMER_COPY.getPassCode} /> : null}
        </span>
      }
      label={CUSTOMER_COPY.getPass}
      kind="getpass"
      size={size}
      className={className}
    >
      <b>{CUSTOMER_COPY.getPass}</b>
    </InfoLine>
  );
}
