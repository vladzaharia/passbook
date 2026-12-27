import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  CorrectionReceiptSchema,
  type CorrectionReview,
  type ReviewSubject,
  ReviewSubjectSchema,
} from '@/shared/contracts/person-corrections.ts';
import { SessionResponseSchema } from '@/shared/contracts/session.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '@/web/lib/api.ts';
import { Button, Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import { type ReviewHandoff, reviewPath } from './handoff.ts';
import { ReviewForm } from './review-form.tsx';

type RequestCase = NonNullable<ReviewSubject['request']>;
const reopen = 'Open the case again from Users.';

async function loadCase(ref: ReviewHandoff, signal: AbortSignal) {
  const options = { signal, timeoutMs: PAGE_FETCH_TIMEOUT_MS };
  const session = await api.get('/api/v1/session', SessionResponseSchema, options);
  if (
    signal.aborted ||
    !session.authenticated ||
    session.amr !== 'oidc' ||
    !session.roles.includes('admin') ||
    session.user.id !== ref.adminId
  )
    return null;
  const headers = { 'x-passbook-account': ref.adminId };
  const { request } = await api.get(
    `${reviewPath}/subject/${encodeURIComponent(ref.userId)}`,
    ReviewSubjectSchema,
    { ...options, headers },
  );
  if (
    !request ||
    signal.aborted ||
    document.hidden ||
    !navigator.onLine ||
    request.caseId !== ref.caseId ||
    request.revision !== ref.revision ||
    request.state !== ref.state ||
    Math.min(request.expiresAt, request.reviewUntil) <= Date.now()
  )
    return null;
  return { request, headers: { ...headers, 'x-csrf-token': session.csrfToken } };
}

// This page owns the scanner document. No pass reader, device credentials or scan queue are mounted.
export function IdentityScan({ ticket }: { ticket: ReviewHandoff | null }) {
  const [request, setRequest] = useState<RequestCase | null>(null);
  const [message, setMessage] = useState(ticket ? 'Checking case…' : reopen);
  const active = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const end = useCallback((status: string) => {
    active.current?.abort();
    active.current = null;
    setRequest(null);
    setMessage(status);
  }, []);
  useLayoutEffect(() => {
    if (!ticket || ticket.until <= Date.now() || document.hidden || !navigator.onLine) {
      end(reopen);
      return;
    }
    const run = new AbortController();
    active.current = run;
    const close = () => {
      if (!run.signal.aborted) end(reopen);
    };
    const hidden = () => {
      if (document.hidden) close();
    };
    window.addEventListener('pagehide', close);
    window.addEventListener('offline', close);
    document.addEventListener('visibilitychange', hidden);
    let timer: number | undefined;
    void loadCase(ticket, run.signal)
      .then((value) => {
        if (run.signal.aborted) return;
        if (!value || ticket.until <= Date.now()) return close();
        setRequest(value.request);
        setMessage('');
        const until = Math.min(value.request.reviewUntil, value.request.expiresAt);
        timer = window.setTimeout(close, Math.max(0, until - Date.now()));
      })
      .catch(() => {
        if (!run.signal.aborted) close();
      });
    return () => {
      run.abort();
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', close);
      window.removeEventListener('offline', close);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [ticket, end]);

  const verify = useCallback(async () => {
    const run = active.current;
    if (
      !ticket ||
      !run ||
      run.signal.aborted ||
      !request ||
      Math.min(request.expiresAt, request.reviewUntil) <= Date.now()
    )
      return null;
    try {
      const fresh = await loadCase(ticket, run.signal);
      if (run.signal.aborted) return null;
      if (fresh && Math.min(request.expiresAt, request.reviewUntil) > Date.now()) return fresh;
    } catch {
      if (run.signal.aborted) return null;
    }
    end(reopen);
    return null;
  }, [ticket, request, end]);
  const verifyCapture = useCallback(async () => Boolean(await verify()), [verify]);

  async function submit(body: CorrectionReview) {
    const run = active.current;
    if (!ticket || !run || submitting.current || run.signal.aborted) return;
    submitting.current = true;
    setRequest(null);
    setMessage('Checking case…');
    const fresh = await verify();
    if (!fresh || run.signal.aborted) {
      if (!run.signal.aborted) end(reopen);
      return;
    }
    try {
      const receipt = await api.post(
        `${reviewPath}/${encodeURIComponent(ticket.caseId)}/review`,
        CorrectionReceiptSchema,
        body,
        { signal: run.signal, timeoutMs: PAGE_FETCH_TIMEOUT_MS, headers: fresh.headers },
      );
      if (!run.signal.aborted) end(`Correction ${receipt.state}`);
    } catch {
      if (!run.signal.aborted) end(reopen);
    }
  }

  return (
    <main className="h-dvh overflow-auto p-4">
      <div className="mx-auto max-w-xl">
        <Card>
          <CardHeader
            title="Identity review"
            actions={
              <Button asChild size="sm" variant="outline">
                <a
                  href={
                    ticket
                      ? `/admin/platform/users/${encodeURIComponent(ticket.userId)}`
                      : '/admin/platform/users'
                  }
                >
                  Back to Users
                </a>
              </Button>
            }
          />
          <CardBody>
            {message && <span role="status">{message}</span>}
            {ticket && request && (
              <ReviewForm
                request={request}
                userId={ticket.userId}
                verifyCapture={verifyCapture}
                submit={(body) => void submit(body)}
              />
            )}
          </CardBody>
        </Card>
      </div>
    </main>
  );
}
