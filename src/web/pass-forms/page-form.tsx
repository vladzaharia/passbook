import { useRef } from 'react';
import { HtmlFrame } from './html-frame.tsx';
import { CodeMarker } from './markers.tsx';
import { Phone } from './phone.tsx';
import { pageFrame } from './render-html.ts';
import { DEFAULT_SCALE, type FormProps } from './types.ts';

/** The real holder pass page in a phone browser. */
export function PageForm({ data, scale = DEFAULT_SCALE.page, theme }: FormProps) {
  const stage = useRef<HTMLDivElement>(null);
  return (
    <Phone
      scale={scale}
      stage={stage}
      overlay={<CodeMarker stage={stage} target=".pc-barcode-svg" kind="code" />}
    >
      <HtmlFrame src={pageFrame(theme)} title={`${data.template} page`} />
    </Phone>
  );
}
