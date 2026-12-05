import { CardForm } from './card-form.tsx';
import { FORMS_COPY } from './copy.ts';
import { EmailForm } from './email-form.tsx';
import { PageForm } from './page-form.tsx';
import { PaperForm } from './paper-form.tsx';
import { DEFAULT_SCALE, FORM_KINDS, type FormKind, type FormsData } from './types.ts';
import { WalletForm } from './wallet-form.tsx';
import './forms.css';
import './forms-marks.css';

export interface PassFormsProps {
  data: FormsData;
  /** Which forms to draw, in this order. Default: all that the data can draw. */
  forms?: readonly FormKind[] | undefined;
  /** Per-form scale over `DEFAULT_SCALE`. */
  scale?: Partial<Record<FormKind, number>> | undefined;
  /** Paper's loupe for the code at actual size. */
  loupe?: boolean | undefined;
  /** Force a theme; by default the page's. */
  theme?: 'light' | 'dark' | undefined;
  /** Number the forms 1 to 5 as the printed pages do. */
  numbered?: boolean | undefined;
  className?: string | undefined;
}

const available = (k: FormKind, d: FormsData) =>
  (k !== 'card' || d.card !== undefined) && (k !== 'paper' || d.paper !== undefined);

/** One template's pass in each form a holder can show at the door, from preview data. For staff training. */
export function PassForms({
  data,
  forms = FORM_KINDS,
  scale,
  loupe,
  theme,
  numbered,
  className,
}: PassFormsProps) {
  const shown = forms.filter((k) => available(k, data));
  return (
    <section
      className={className ? `pf-root ${className}` : 'pf-root'}
      data-theme={theme}
      aria-label={`${data.template} forms`}
    >
      {shown.map((kind, i) => {
        const s = scale?.[kind] ?? DEFAULT_SCALE[kind];
        return (
          <figure key={kind} className="pf-form" data-kind={kind}>
            <figcaption>
              {numbered ? <span className="pf-num">{i + 1}</span> : null}
              <strong>{FORMS_COPY.label[kind]}</strong>
              <span>{FORMS_COPY.action[kind]}</span>
            </figcaption>
            {kind === 'wallet' ? <WalletForm data={data} scale={s} theme={theme} /> : null}
            {kind === 'email' ? <EmailForm data={data} scale={s} theme={theme} /> : null}
            {kind === 'page' ? <PageForm data={data} scale={s} theme={theme} /> : null}
            {kind === 'card' ? <CardForm data={data} scale={s} theme={theme} /> : null}
            {kind === 'paper' ? (
              <PaperForm data={data} scale={s} theme={theme} loupe={loupe ?? true} />
            ) : null}
          </figure>
        );
      })}
    </section>
  );
}
