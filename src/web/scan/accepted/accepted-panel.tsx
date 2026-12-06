import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ComponentProps, useState } from 'react';
import { FORMS_COPY, type FormKind, PassForms } from '../../pass-forms/index.ts';
import { ACCEPTED_COPY } from './copy.ts';
import { FormIcon } from './form-icon.tsx';
import { type CurrentTemplate, keepForm, matchCurrent, orderStack, stepIndex } from './model.ts';
import type { AcceptedState } from './use-accepted-passes.ts';

/**
 * The shared body of every Accepted passes surface: the template, ‹ › between templates, one tab per
 * form it comes in, the form drawn. Each surface brings its own shell and passes the state in.
 */
export function AcceptedPanel({
  state,
  onRetry,
  current,
  onForm,
  scale,
}: {
  state: AcceptedState;
  onRetry: () => void;
  /** The open record's template: its pass leads the stack and reads This pass. */
  current?: CurrentTemplate | null | undefined;
  /** Told each form the staff member picks (the Desk practice ticks on Email). */
  onForm?: ((kind: FormKind) => void) | undefined;
  /** Per-form size for a shell narrower than the sheet. */
  scale?: ComponentProps<typeof PassForms>['scale'];
}) {
  const [index, setIndex] = useState(0);
  const [kind, setKind] = useState<FormKind>('wallet');
  const passes = state.status === 'ready' ? state.passes : [];
  const thisId = matchCurrent(passes, current);
  const stack = orderStack(passes, thisId);
  // A new verdict reorders the stack: start again at its pass.
  const [seen, setSeen] = useState(thisId);
  if (seen !== thisId) {
    setSeen(thisId);
    setIndex(0);
  }
  const at = Math.min(index, Math.max(stack.length - 1, 0));
  const pass = stack[at];
  const shown = keepForm(pass, kind);
  const many = stack.length > 1;
  const go = (by: 1 | -1) => {
    const next = stepIndex(at, stack.length, by);
    setIndex(next);
    setKind(keepForm(stack[next], kind));
  };
  return (
    <div className="scan-acc" data-testid="accepted-panel">
      <div className="scan-acc-head">
        {many ? (
          <button
            type="button"
            className="scan-acc-nav"
            aria-label={ACCEPTED_COPY.prev}
            data-testid="accepted-prev"
            onClick={() => go(-1)}
          >
            <ChevronLeft aria-hidden size={22} />
          </button>
        ) : null}
        <div className="scan-acc-name">
          <h2 dir="auto">{pass?.name ?? ' '}</h2>
          {pass && pass.id === thisId ? (
            <span className="scan-acc-this">{ACCEPTED_COPY.thisPass}</span>
          ) : null}
        </div>
        {many ? (
          <button
            type="button"
            className="scan-acc-nav"
            aria-label={ACCEPTED_COPY.next}
            data-testid="accepted-next"
            onClick={() => go(1)}
          >
            <ChevronRight aria-hidden size={22} />
          </button>
        ) : null}
      </div>
      {many ? (
        <div
          className="scan-acc-pips"
          role="img"
          aria-label={ACCEPTED_COPY.position(at + 1, stack.length)}
        >
          {stack.map((x, i) => (
            <span key={x.id} data-on={i === at || undefined} />
          ))}
        </div>
      ) : null}
      <div className="scan-acc-tabs" role="tablist" aria-label={ACCEPTED_COPY.forms}>
        {(pass?.forms ?? (['wallet', 'email', 'page', 'card', 'paper'] as const)).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={`acc-tab-${k}`}
            aria-selected={k === shown}
            aria-controls="acc-body"
            title={ACCEPTED_COPY.formTitle[k]}
            disabled={!pass}
            data-testid={`accepted-tab-${k}`}
            onClick={() => {
              setKind(k);
              onForm?.(k);
            }}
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
        {pass ? (
          <PassForms key={`${pass.id}-${shown}`} data={pass.data} forms={[shown]} scale={scale} />
        ) : state.status === 'error' ? (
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
