import { useEffect, useRef, useState } from 'react';
import type { StaffProfileView } from '../../../../shared/contracts/scan-profile-view.ts';
import { Button } from '../../../ui/index.ts';
import { ScanApiError } from '../../api/errors.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { scanId } from '../../platform/id.ts';
import { ProfileReviewFields } from './profile-review.tsx';

type Result = { step: 'continue'; continuation: string } | { step: 'cancel' };
type Pending = { receiptId: string; choice: 'matched' | 'mismatch'; expiresAt: number };
export function ProfileDeskReview({
  api,
  invitationId,
  onFinish,
}: {
  api: ScanApi;
  invitationId: string;
  onFinish: (result: Result) => void;
}) {
  const [display, setDisplay] = useState<Extract<StaffProfileView, { step: 'display' }> | null>(
    null,
  );
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Waiting for the customer to review.');
  const key = useRef(scanId());
  const abort = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!display) return;
    const active = display;
    const controller = new AbortController();
    let poll: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      controller.abort();
      setDisplay(null);
      setMessage('Review expired.');
    };
    const timer = setTimeout(clear, Math.max(0, Math.min(15000, active.expiresAt - Date.now())));
    const hide = () => {
      if (document.hidden) clear();
    };
    async function refresh() {
      try {
        const result = await api.openProfileReset({ invitationId }, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.step !== 'viewed' || active.expiresAt <= Date.now()) return clear();
        poll = setTimeout(() => void refresh(), 1500);
      } catch {
        if (!controller.signal.aborted) clear();
      }
    }
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', clear);
    if (document.hidden) clear();
    else poll = setTimeout(() => void refresh(), 1500);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(poll);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', clear);
    };
  }, [api, display, invitationId]);
  async function open() {
    setBusy(true);
    setMessage('');
    try {
      const value = await api.openProfileReset({ invitationId }, { signal: abort.current.signal });
      if (abort.current.signal.aborted) return;
      if (value.step === 'display' && value.expiresAt > Date.now()) setDisplay(value);
      else
        setMessage(
          value.step === 'viewed'
            ? 'This review was already opened.'
            : 'Waiting for the customer to review.',
        );
    } catch (error) {
      if (!abort.current.signal.aborted)
        setMessage(
          error instanceof ScanApiError && error.status === 403
            ? 'You cannot review here.'
            : 'Waiting for the customer to review.',
        );
    } finally {
      if (!abort.current.signal.aborted) setBusy(false);
    }
  }
  async function send(value: Pending) {
    if (value.expiresAt <= Date.now()) {
      setPending(null);
      setMessage('Review expired.');
      return;
    }
    setBusy(true);
    try {
      const result = await api.recordProfileReset(
        {
          invitationId,
          receiptId: value.receiptId,
          outcome: value.choice,
          idempotencyKey: key.current,
        },
        { signal: abort.current.signal },
      );
      if (!abort.current.signal.aborted) {
        setPending(null);
        onFinish(result.step === 'continue' ? result : { step: 'cancel' });
      }
    } catch {
      if (!abort.current.signal.aborted) {
        setPending(value);
        setMessage('Could not save the review.');
      }
    } finally {
      if (!abort.current.signal.aborted) setBusy(false);
    }
  }
  function outcome(choice: 'matched' | 'mismatch') {
    if (!display || display.expiresAt <= Date.now()) return;
    const value = { receiptId: display.receiptId, choice, expiresAt: display.expiresAt };
    setDisplay(null);
    void send(value);
  }
  return (
    <>
      {!display && !pending ? (
        <Button disabled={busy} onClick={() => void open()}>
          Check request
        </Button>
      ) : null}
      {display ? (
        <section className="op-profile-review" aria-label="Check details">
          <ProfileReviewFields outputs={display.outputs} />
          <div className="op-profile-answer">
            <Button variant="outline" disabled={busy} onClick={() => outcome('mismatch')}>
              Mismatch
            </Button>
            <Button disabled={busy} onClick={() => outcome('matched')}>
              Match
            </Button>
          </div>
        </section>
      ) : null}
      {pending ? (
        <Button disabled={busy} onClick={() => void send(pending)}>
          Retry
        </Button>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </>
  );
}
