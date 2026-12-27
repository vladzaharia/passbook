import { useEffect, useRef, useState } from 'react';
import {
  CorrectionReceiptSchema,
  type CorrectionReview,
  ReviewerReceiptSchema,
  type ReviewSubject,
  ReviewSubjectSchema,
} from '@/shared/contracts/person-corrections.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '@/web/lib/api.ts';
import { Button, Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import { reviewPath as base, openIdScanner } from './handoff.ts';
import { ReviewForm } from './review-form.tsx';

const status = {
  unavailable: 'No review assignment',
  eligible: 'Eligible reviewer',
  designated: 'Designated reviewer',
};

export function ReviewCard({ userId, adminId }: { userId: string; adminId: string }) {
  const [subject, setSubject] = useState<ReviewSubject | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const close = () => {
      active.current?.abort();
      setSubject(null);
      setMessage('');
      setBusy(false);
    };
    const hidden = () => {
      if (document.hidden) close();
    };
    window.addEventListener('pagehide', close);
    window.addEventListener('offline', close);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', close);
      window.removeEventListener('offline', close);
      document.removeEventListener('visibilitychange', hidden);
      active.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!subject?.request) return;
    const timer = window.setTimeout(
      () => {
        setSubject(null);
        setMessage('Open the case again');
      },
      Math.max(0, Math.min(subject.request.expiresAt, subject.request.reviewUntil) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [subject]);

  async function open(action?: 'designate' | 'revoke' | CorrectionReview) {
    if (busy || document.hidden) return;
    const run = new AbortController();
    active.current?.abort();
    active.current = run;
    const options = {
      signal: run.signal,
      timeoutMs: PAGE_FETCH_TIMEOUT_MS,
      headers: { 'x-passbook-account': adminId },
    };
    const request = subject?.request;
    setBusy(true);
    setSubject(null);
    setMessage('');
    try {
      if (typeof action === 'string') {
        await api.post(`${base}/reviewers`, ReviewerReceiptSchema, { userId, action }, options);
      } else if (action && request) {
        const receipt = await api.post(
          `${base}/${encodeURIComponent(request.caseId)}/review`,
          CorrectionReceiptSchema,
          action,
          options,
        );
        if (!run.signal.aborted) setMessage(`Correction ${receipt.state}`);
        return;
      }
      const next = await api.get(
        `${base}/subject/${encodeURIComponent(userId)}`,
        ReviewSubjectSchema,
        options,
      );
      if (!run.signal.aborted) {
        if (
          next.request &&
          Math.min(next.request.expiresAt, next.request.reviewUntil) <= Date.now()
        )
          setMessage('Open the case again');
        else setSubject(next);
      }
    } catch {
      if (!run.signal.aborted) setMessage('Review unavailable. Check the case again.');
    } finally {
      if (!run.signal.aborted) setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Identity review"
        actions={
          <Button
            size="sm"
            variant="ghost"
            loading={busy}
            onClick={() => {
              if (subject) setSubject(null);
              else void open();
            }}
          >
            {subject ? 'Close' : 'Open'}
          </Button>
        }
      />
      {message && <CardBody role="status">{message}</CardBody>}
      {subject && (
        <CardBody className="grid gap-4 text-sm">
          {(subject.designation !== 'unavailable' || !subject.request) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{status[subject.designation]}</span>
              {subject.designation === 'eligible' && (
                <Button variant="outline" onClick={() => void open('designate')}>
                  Designate for 90 days
                </Button>
              )}
              {subject.designation === 'designated' && (
                <Button variant="outline" onClick={() => void open('revoke')}>
                  Remove reviewer
                </Button>
              )}
            </div>
          )}
          {subject.request && (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  if (subject.request && !openIdScanner(adminId, userId, subject.request)) {
                    setMessage('Scanner unavailable. Check the original manually.');
                  }
                }}
              >
                Open ID scanner
              </Button>
              <ReviewForm
                request={subject.request}
                userId={userId}
                submit={(body) => void open(body)}
              />
            </>
          )}
        </CardBody>
      )}
    </Card>
  );
}
