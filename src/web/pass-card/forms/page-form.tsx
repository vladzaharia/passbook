import { useRef } from 'react';
import { PassCard } from '../PassCard.tsx';
import { CodeMarker } from './markers.tsx';
import { OrgMark } from './org-mark.tsx';
import { Phone } from './phone.tsx';
import { DEFAULT_SCALE, type FormProps } from './types.ts';

/** The holder's pass page in a phone browser: org bar, notice, the pass with its code. */
export function PageForm({ data, scale = DEFAULT_SCALE.page }: FormProps) {
  const stage = useRef<HTMLDivElement>(null);
  return (
    <Phone
      scale={scale}
      stage={stage}
      overlay={<CodeMarker stage={stage} target=".pc-barcode-svg" kind="code" />}
    >
      <div className="pf-page-bar">
        <OrgMark org={data.org} />
      </div>
      {data.testNotice ? <p className="pf-notice">{data.testNotice}</p> : null}
      <h3 className="pf-page-title">{data.template}</h3>
      <div className="pf-page-card">
        <PassCard view={data.view} />
      </div>
    </Phone>
  );
}
