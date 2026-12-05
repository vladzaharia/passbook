import { useRef } from 'react';
import { PassCard } from '../pass-card/PassCard.tsx';
import { FORMS_COPY } from './copy.ts';
import { CodeMarker } from './markers.tsx';
import { Phone } from './phone.tsx';
import { DEFAULT_SCALE, type FormProps } from './types.ts';

/** The pass on the phone master, in the Wallet app. */
export function WalletForm({ data, scale = DEFAULT_SCALE.wallet }: FormProps) {
  const stage = useRef<HTMLDivElement>(null);
  return (
    <Phone
      scale={scale}
      stage={stage}
      overlay={<CodeMarker stage={stage} target=".pc-barcode-svg" kind="code" />}
    >
      <div className="pf-wallet-bar">
        <span>{FORMS_COPY.done}</span>
      </div>
      <div className="pf-wallet-card">
        <PassCard view={data.view} />
      </div>
    </Phone>
  );
}
