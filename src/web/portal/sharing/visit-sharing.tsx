import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { CustomerVisitNoticeSchema } from '@/shared/contracts/profile-customer.ts';
import { ProfileDecisionReceiptSchema } from '@/shared/contracts/profile-decision.ts';
import { shareDuration, sharedField, sharedHistory } from '@/shared/copy/profile-sharing.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../../lib/api.ts';
import { sessionQuery } from '../../lib/session.ts';
import { takeSharingCode } from '../../lib/sharing-code.ts';
import { Button, Card, CardBody, CardHeader } from '../../ui/index.ts';

const path = '/api/v1/me/profile/sharing/visit';
type Review = typeof CustomerVisitNoticeSchema._output;
type Operation = 'accept' | 'decline';
type State = 'loading' | 'failed' | 'ready' | 'expired' | 'approved' | 'desk' | 'declined';
const resultText = {
  loading: 'Opening visit…',
  expired: 'Visit ended. Scan again.',
  failed: 'Couldn’t confirm this visit. Scan again.',
  approved: 'Allowed. Return to the scanner.',
  desk: 'Allowed. Show this pass at the desk.',
  declined: 'Declined. Go to the desk.',
};
const rank = { self: 0, endpoint: 1, verified: 2 } as const;

function Details({ review }: { review: Review }) {
  const { notice, passId, templateName, device, site } = review;
  const { policy: p } = notice;
  const history = sharedHistory(p.history);
  const fields = notice.fields.map((f) => {
    const label = sharedField(f.output, p.ageThreshold);
    return f.available && f.assurance && rank[f.assurance] >= rank[p.assurance]
      ? label
      : label + ' (unavailable)';
  });
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm wrap-anywhere">
      <dt className="text-fg-muted">Pass</dt>
      <dd>
        {templateName} · {passId.slice(-6).toUpperCase()}
      </dd>
      <dt className="text-fg-muted">Visit</dt>
      <dd>
        {site} · {device}
        {review.staffedDesk ? ' · At the desk' : ''}
      </dd>
      <dt className="text-fg-muted">Required for</dt>
      <dd>Check-in</dd>
      <dt className="text-fg-muted">Shared with</dt>
      <dd>
        {p.recipient} · {p.audience}
      </dd>
      <dt className="text-fg-muted">Details</dt>
      <dd>{fields.join(', ')}</dd>
      {history ? (
        <>
          <dt className="text-fg-muted">History</dt>
          <dd>{history}</dd>
        </>
      ) : null}
      {p.necessity ? (
        <>
          <dt className="text-fg-muted">Reason</dt>
          <dd>{p.necessity}</dd>
        </>
      ) : null}
      <dt className="text-fg-muted">Access</dt>
      <dd>
        {p.use === 'once' ? 'One visit' : 'Ongoing'} · {shareDuration(p.durationSeconds)}
      </dd>
      <dt className="text-fg-muted">Changes</dt>
      <dd>{p.updates === 'reauthorize' ? 'Ask again' : 'Include updates'}</dd>
      <dt className="text-fg-muted">Retention</dt>
      <dd>{p.retention}</dd>
      {p.alternative ? (
        <>
          <dt className="text-fg-muted">Alternative</dt>
          <dd>{p.alternative}</dd>
        </>
      ) : null}
    </dl>
  );
}

function Visit({ userId, locator }: { userId: string; locator: string }) {
  const cache = useQueryClient();
  const [view, show] = useState<State>('loading');
  const [review, set] = useState<Review | null>(null);
  const [busy, pending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const current = () => {
    const s = cache.getQueryData(sessionQuery.queryKey);
    return s?.authenticated && s.user.id === userId && s.amr === 'oidc';
  };
  useEffect(() => {
    const run = new AbortController();
    request.current = run;
    const stop = () => {
      run.abort();
      clearTimeout(timer.current);
    };
    const end = () => {
      stop();
      set(null);
      show('expired');
    };
    window.addEventListener('pagehide', end);
    queueMicrotask(() => {
      if (run.signal.aborted) return;
      const session = cache.getQueryData(sessionQuery.queryKey);
      if (session?.authenticated && session.user.id === userId && session.amr === 'oidc') {
        void api
          .post(
            `${path}/preview`,
            CustomerVisitNoticeSchema,
            { locator },
            {
              headers: { 'x-passbook-account': userId, 'idempotency-key': crypto.randomUUID() },
              signal: run.signal,
              timeoutMs: PAGE_FETCH_TIMEOUT_MS,
            },
          )
          .then(
            (next) => {
              if (run.signal.aborted) return;
              const left = next.expiresAt - Date.now();
              if (left <= 0) {
                end();
                return;
              }
              timer.current = setTimeout(end, Math.min(left, 90_000));
              set(next);
              show('ready');
            },
            () => {
              if (!run.signal.aborted) show('failed');
            },
          );
      } else end();
    });
    return () => {
      stop();
      window.removeEventListener('pagehide', end);
    };
  }, [userId, locator, cache]);
  async function decide(operation: Operation) {
    const run = request.current;
    if (!run || run.signal.aborted || !current() || !review || busy || view !== 'ready') return;
    pending(true);
    try {
      const { notice } = review;
      const result = await api.post(
        `${path}/decision`,
        ProfileDecisionReceiptSchema,
        {
          locator,
          operation,
          ...(review.staffedDesk ? { staffedDesk: true } : {}),
          expectedRevision: notice.revision,
          noticeDigest: notice.noticeDigest,
        },
        {
          headers: { 'x-passbook-account': userId, 'idempotency-key': crypto.randomUUID() },
          signal: run.signal,
          timeoutMs: PAGE_FETCH_TIMEOUT_MS,
        },
      );
      if (run.signal.aborted || !current()) return;
      clearTimeout(timer.current);
      set(null);
      const expected = operation === 'accept' ? 'approved' : 'declined';
      show(
        result.requestId === notice.requestId && result.state === expected
          ? review.staffedDesk && expected === 'approved'
            ? 'desk'
            : expected
          : 'failed',
      );
    } catch {
      if (!run.signal.aborted && current()) {
        set(null);
        show('failed');
      }
    }
  }
  const available = review?.notice.fields.every(
    (f) => f.assurance && f.available && rank[f.assurance] >= rank[review.notice.policy.assurance],
  );
  return (
    <Card className="lg:col-span-2">
      <CardHeader title="Share details?" />
      <CardBody>
        {view === 'ready' && review ? (
          <>
            <Details review={review} />
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void decide('decline')} disabled={busy}>
                Decline
              </Button>
              <Button onClick={() => void decide('accept')} disabled={busy || !available}>
                {review.staffedDesk ? 'Accept at the desk' : 'Accept'}
              </Button>
            </div>
          </>
        ) : (
          <p role="status" className="text-sm">
            {view !== 'ready' ? resultText[view] : ''}
          </p>
        )}
      </CardBody>
    </Card>
  );
}

export function VisitSharing({ userId }: { userId: string }) {
  const [locator, set] = useState<string | null>(null);
  useEffect(() => {
    const code = takeSharingCode('visit');
    if (code) set(code);
  }, []);
  return locator ? <Visit userId={userId} locator={locator} /> : null;
}
