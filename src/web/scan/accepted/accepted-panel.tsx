import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { FORMS_COPY, type FormKind, type FormsData, PassForms } from '../../pass-forms/index.ts';
import { ACCEPTED_COPY } from './copy.ts';
import { FormIcon } from './form-icon.tsx';
import type { AcceptedTemplate } from './source.ts';

export type FormsState = { s: 'loading' } | { s: 'error' } | { s: 'ready'; data: FormsData };

const KINDS: readonly FormKind[] = ['wallet', 'email', 'page', 'card', 'paper'];
const present = (d: FormsData): FormKind[] =>
  KINDS.filter((k) => (k !== 'card' || d.card) && (k !== 'paper' || d.paper));

/** The panel's body: the template, ‹ › between templates, one tab per form it comes in, the form drawn. */
export function AcceptedPanel({
  templates,
  index,
  onIndex,
  state,
  onRetry,
  thisPass,
}: {
  templates: readonly AcceptedTemplate[];
  index: number;
  onIndex: (i: number) => void;
  state: FormsState;
  onRetry: () => void;
  /** Id of the template the open record is on: it reads This pass. */
  thisPass?: string | undefined;
}) {
  const [form, setForm] = useState<FormKind>('wallet');
  const t = templates[index];
  const kinds = state.s === 'ready' ? present(state.data) : [];
  const shown = kinds.includes(form) ? form : (kinds[0] ?? form);
  useEffect(() => {
    if (kinds.length > 0 && !kinds.includes(form)) setForm(kinds[0] as FormKind);
  }, [kinds, form]);
  const step = (d: number) => onIndex((index + d + templates.length) % templates.length);
  const many = templates.length > 1;
  return (
    <div className="scan-acc" data-testid="accepted-panel">
      <div className="scan-acc-head">
        {many ? (
          <button
            type="button"
            className="scan-acc-nav"
            aria-label={ACCEPTED_COPY.prev}
            data-testid="accepted-prev"
            onClick={() => step(-1)}
          >
            <ChevronLeft aria-hidden size={22} />
          </button>
        ) : null}
        <div className="scan-acc-name">
          <h2 dir="auto">{t?.name}</h2>
          {thisPass && t?.id === thisPass ? <span className="scan-acc-this">This pass</span> : null}
        </div>
        {many ? (
          <button
            type="button"
            className="scan-acc-nav"
            aria-label={ACCEPTED_COPY.next}
            data-testid="accepted-next"
            onClick={() => step(1)}
          >
            <ChevronRight aria-hidden size={22} />
          </button>
        ) : null}
      </div>
      {many ? (
        <div className="scan-acc-pips" role="img" aria-label={pos(index, templates.length)}>
          {templates.map((x, i) => (
            <span key={x.id} data-on={i === index || undefined} />
          ))}
        </div>
      ) : null}
      <div className="scan-acc-tabs" role="tablist" aria-label={ACCEPTED_COPY.forms}>
        {(kinds.length ? kinds : KINDS.slice(0, 3)).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={`acc-tab-${k}`}
            aria-selected={k === shown}
            aria-controls="acc-body"
            disabled={state.s !== 'ready'}
            data-testid={`accepted-tab-${k}`}
            onClick={() => setForm(k)}
          >
            <FormIcon kind={k} size={18} />
            {FORMS_COPY.label[k]}
          </button>
        ))}
      </div>
      <div
        className="scan-acc-body"
        id="acc-body"
        role="tabpanel"
        aria-labelledby={`acc-tab-${shown}`}
      >
        {state.s === 'ready' ? (
          <PassForms key={`${t?.id}-${shown}`} data={state.data} forms={[shown]} />
        ) : state.s === 'error' ? (
          <div className="scan-acc-fail" role="alert">
            <p>{ACCEPTED_COPY.failed}</p>
            <button type="button" className="scan-acc-retry" onClick={onRetry}>
              {ACCEPTED_COPY.retry}
            </button>
          </div>
        ) : (
          <div className="scan-acc-load" role="status" aria-label={ACCEPTED_COPY.loading} />
        )}
      </div>
    </div>
  );
}

const pos = (i: number, n: number) =>
  ACCEPTED_COPY.position.replace('{i}', String(i + 1)).replace('{n}', String(n));
