import { useCallback, useEffect, useRef, useState } from 'react';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import type {
  CardOnlyInput,
  CardOnlyNotice,
  CardValues,
} from '../../../shared/contracts/scan-card-only.ts';
import { Button } from '../../ui/index.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { InputClaims } from '../input/claim.ts';
import { scanId } from '../platform/id.ts';
import { CardOnlyForm, cardDisplay } from './card-only-form.tsx';

type Result = { step: 'continue'; continuation: string } | { step: 'cancel' };
type Scope = { caseId: string; presentationId: string; revision: number; expiresAt: number };
type State =
  | { step: 'waiting' | 'busy' | 'failed' }
  | { step: 'form'; notice: CardOnlyNotice; input: CardOnlyInput }
  | { step: 'display'; values: CardValues; receiptId: string; expiresAt: number };

async function evidence(
  api: ScanApi,
  tag: TagRead,
  actionId: string,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<CardOnlyInput['evidence']> {
  if (!tag.uid || tag.uidRandom || tag.incomplete || tag.source === 'keyboard')
    throw new Error('Use a supported card reader.');
  if (!tag.ndef) return { kind: 'basic', uid: tag.uid };
  const intent = await api.presentationIntent({ actionId, idempotencyKey }, signal);
  const reserved = await api
    .reservePresentation({ intent, evidence: { kind: 'sun', tag } }, signal)
    .catch(() => {
      if (signal.aborted) throw new Error('Card review closed.');
      return api.presentationStatus(idempotencyKey, signal);
    });
  if (reserved.state !== 'reserved') throw new Error('Tap again.');
  return { kind: 'sun', presentation: reserved.presentation };
}

export function CardOnlyDesk({
  api,
  claims,
  scope,
  actionId,
  confirmedTap,
  onFinish,
}: {
  api: ScanApi;
  claims: InputClaims;
  confirmedTap?: { idempotencyKey: string; presentation: string } | undefined;
  scope: Scope;
  actionId: string;
  onFinish: (result: Result) => void;
}) {
  const confirmedKey = confirmedTap?.idempotencyKey,
    confirmedReference = confirmedTap?.presentation;
  const [state, setState] = useState<State>({ step: confirmedTap ? 'busy' : 'waiting' });
  const current = useRef<AbortController | null>(null);
  const inputRelease = useRef<(() => void) | null>(null);
  const finish = useRef(onFinish);
  finish.current = onFinish;
  const complete = useCallback((result: Result) => {
    current.current?.abort();
    setState({ step: 'failed' });
    inputRelease.current?.();
    finish.current(result);
  }, []);
  const close = useCallback(() => complete({ step: 'cancel' }), [complete]);
  useEffect(() => {
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    let captured = false;
    const fail = () => {
      controller.abort();
      setState({ step: 'failed' });
    };
    const hidden = () => {
      if (document.hidden) fail();
    };
    const timer = setTimeout(fail, Math.max(0, scope.expiresAt - Date.now()));
    async function preview(idempotencyKey: string, evidence: CardOnlyInput['evidence']) {
      if (signal.aborted) return;
      const input = {
        caseId: scope.caseId,
        presentationId: scope.presentationId,
        expectedRevision: scope.revision,
        idempotencyKey,
        evidence,
      };
      const notice = await api.previewCardOnly(input, signal);
      if (signal.aborted) return;
      if (!notice.existing) return setState({ step: 'form', notice, input });
      const display = await api.viewCardOnly(
        { ...input, presentation: notice.presentation },
        signal,
      );
      if (signal.aborted) return;
      if (display.step !== 'display' || display.expiresAt <= Date.now()) return fail();
      setState(display);
    }
    // The enclosing visit retains capture through an approved second presentation.
    const held = !!confirmedKey && !!confirmedReference;
    const release = held
      ? null
      : claims.acquire('presentation', {
          reset: fail,
          read(read) {
            if (signal.aborted || !('tag' in read)) return;
            if (captured) return fail();
            captured = true;
            setState({ step: 'busy' });
            const idempotencyKey = scanId();
            void evidence(api, read.tag, actionId, idempotencyKey, signal)
              .then((value) => preview(idempotencyKey, value))
              .catch(fail);
          },
        });
    if (held) {
      if (!claims.held()) fail();
      else
        queueMicrotask(() => {
          void preview(confirmedKey, { kind: 'sun', presentation: confirmedReference }).catch(fail);
        });
    }
    inputRelease.current = release;
    if (!held && !release) fail();
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', fail);
    return () => {
      controller.abort();
      clearTimeout(timer);
      release?.();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', fail);
    };
  }, [api, claims, scope, actionId, confirmedKey, confirmedReference]);
  useEffect(() => {
    if (state.step !== 'display') return;
    const timer = setTimeout(close, Math.max(0, state.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [state, close]);
  async function save(values: CardValues) {
    if (state.step !== 'form' || !current.current) return;
    const signal = current.current.signal;
    setState({ step: 'busy' });
    try {
      const result = await api.saveCardOnly(
        { ...state.input, presentation: state.notice.presentation, volunteered: true, values },
        signal,
      );
      if (!signal.aborted) complete(result);
    } catch {
      setState({ step: 'failed' });
    }
  }
  async function outcome(outcome: 'matched' | 'mismatch') {
    if (state.step !== 'display' || !current.current) return;
    const signal = current.current.signal;
    setState({ step: 'busy' });
    try {
      const result = await api.outcomeCardOnly(
        { receiptId: state.receiptId, outcome, idempotencyKey: scanId() },
        signal,
      );
      if (!signal.aborted) complete(result.step === 'continue' ? result : { step: 'cancel' });
    } catch {
      setState({ step: 'failed' });
    }
  }
  if (state.step === 'form')
    return <CardOnlyForm notice={state.notice} onSave={save} onCancel={close} />;
  return (
    <section className="card-only" aria-label="Card review">
      {state.step === 'display' ? (
        <>
          <h3>Card only · Test</h3>
          <dl>
            {Object.entries(state.values).map(([key, value]) => (
              <div key={key}>
                <dt>{key === 'full_name' ? 'Name' : key === 'city' ? 'City' : 'Age band'}</dt>
                <dd>{cardDisplay(value)}</dd>
              </div>
            ))}
          </dl>
          <div className="card-only-actions">
            <Button onClick={() => void outcome('matched')}>Matched</Button>
            <Button variant="outline" onClick={() => void outcome('mismatch')}>
              Mismatch
            </Button>
          </div>
        </>
      ) : (
        <p role="status">
          {state.step === 'waiting'
            ? 'Tap the card'
            : state.step === 'busy'
              ? 'Checking card…'
              : 'Start a new card review.'}
        </p>
      )}
      <Button variant="outline" onClick={close}>
        Cancel
      </Button>
    </section>
  );
}
