import { useEffect, useRef, useState } from 'react';
import type { StaffProfileView } from '../../../../shared/contracts/scan-profile-view.ts';
import { Button } from '../../../ui/index.ts';
import { ScanApiError } from '../../api/errors.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { scanId } from '../../platform/id.ts';
import { ProfileReviewFields } from './profile-review.tsx';
import { useDeskSession } from './use-desk-session.ts';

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
  const { session, closed, finish } = useDeskSession(api, onFinish);
  useEffect(() => {
    if (closed || !display) return;
    const active = display;
    const controller = new AbortController();
    let poll: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      controller.abort();
      setDisplay(null);
      setMessage('Review expired.');
    };
    const timer = setTimeout(clear, Math.max(0, Math.min(15000, active.expiresAt - Date.now())));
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
    poll = setTimeout(() => void refresh(), 1500);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(poll);
    };
  }, [api, closed, display, invitationId]);
  async function open() {
    const { signal } = session.current;
    if (signal.aborted) return;
    setBusy(true);
    setMessage('');
    try {
      const value = await api.openProfileReset({ invitationId }, { signal });
      if (signal.aborted) return;
      if (value.step === 'display' && value.expiresAt > Date.now()) setDisplay(value);
      else
        setMessage(
          value.step === 'viewed'
            ? 'This review was already opened.'
            : 'Waiting for the customer to review.',
        );
    } catch (error) {
      if (!signal.aborted)
        setMessage(
          error instanceof ScanApiError && error.status === 403
            ? 'You cannot review here.'
            : 'Waiting for the customer to review.',
        );
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function send(value: Pending) {
    const { signal } = session.current;
    if (signal.aborted) return;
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
        { signal },
      );
      if (!signal.aborted) {
        setPending(null);
        finish(result.step === 'continue' ? result : { step: 'cancel' });
      }
    } catch {
      if (!signal.aborted) {
        setPending(value);
        setMessage('Could not save the review.');
      }
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  function outcome(choice: 'matched' | 'mismatch') {
    if (!display || display.expiresAt <= Date.now()) return;
    const value = { receiptId: display.receiptId, choice, expiresAt: display.expiresAt };
    setDisplay(null);
    void send(value);
  }
  if (closed) return null;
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
