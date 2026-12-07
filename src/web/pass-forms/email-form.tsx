import { useRef } from 'react';
import { HtmlFrame } from './html-frame.tsx';
import { CodeMarker } from './markers.tsx';
import { Phone } from './phone.tsx';
import { EMAIL_FRAME } from './render-html.ts';
import { DEFAULT_SCALE, type FormProps } from './types.ts';

/** The real delivery email in a phone. It carries a picture of the pass and no code, so the holder taps Open your pass. */
export function EmailForm({ data, scale = DEFAULT_SCALE.email }: FormProps) {
  const stage = useRef<HTMLDivElement>(null);
  return (
    <Phone
      scale={scale}
      stage={stage}
      overlay={<CodeMarker stage={stage} target=".e-line" kind="none" />}
    >
      <HtmlFrame src={EMAIL_FRAME} title={`${data.template} email`} />
    </Phone>
  );
}
