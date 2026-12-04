import { useRef } from 'react';
import { HOLDER_COPY } from '../../../shared/copy/holder.ts';
import { FORMS_COPY } from './copy.ts';
import { CodeMarker } from './markers.tsx';
import { OrgMark } from './org-mark.tsx';
import { Phone } from './phone.tsx';
import { DEFAULT_SCALE, type FormProps } from './types.ts';

/** The delivery email in a mail app. It carries a picture of the pass and no code: staff send the holder to Open your pass. */
export function EmailForm({ data, scale = DEFAULT_SCALE.email }: FormProps) {
  const stage = useRef<HTMLDivElement>(null);
  const { org } = data;
  return (
    <Phone
      scale={scale}
      stage={stage}
      overlay={<CodeMarker stage={stage} target=".pf-mail-card" kind="none" />}
    >
      <div className="pf-mail-bar">
        <span>{FORMS_COPY.inbox}</span>
      </div>
      <div className="pf-mail-head">
        <strong>{`Your ${org.name} pass`}</strong>
        <span>{data.holder}</span>
      </div>
      <div className="pf-mail-body">
        <OrgMark org={org} small />
        <h3>{HOLDER_COPY.passReady}</h3>
        {data.testNotice ? <p className="pf-notice">{data.testNotice}</p> : null}
        <div className="pf-mail-card" style={{ background: org.color }}>
          <strong>{data.template}</strong>
          <dl>
            {data.rows.map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd>{r.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <span className="pf-mail-button">{FORMS_COPY.open}</span>
      </div>
    </Phone>
  );
}
