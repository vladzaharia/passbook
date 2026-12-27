import { RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ProfilePreflightResult } from '../../../shared/contracts/scan-profile-checks.ts';
import { shareDuration, sharedField, sharedHistory } from '../../../shared/copy/profile-sharing.ts';
import '../../pass-card/barcode-loader.ts';
import { QrTile } from '../../ui/qr-tile.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { PanelShell } from '../kiosk/screens/panel-shell.tsx';
import { SheetButton, SheetNote } from '../staff-sheet/sheet-frame.tsx';
import './profile-customer.css';

export type ReviewRequest = Extract<ProfilePreflightResult, { step: 'review' }>['request'];
export type CustomerEnd = 'refresh' | 'desk' | 'cancel';

export interface CustomerProps {
  api: Pick<ScanApi, 'profileCustomer'>;
  request: ReviewRequest;
  onFinish: (result: CustomerEnd) => void;
  kiosk?: boolean;
  parentCancels?: boolean;
}

function RequestedTerms({ request: r }: { request: ReviewRequest }) {
  const history = sharedHistory(r.history);
  return (
    <>
      <strong>{r.recipient}</strong>
      <p>Required for check-in · {r.audience}</p>
      <ul className="profile-terms">
        {r.outputs.map((o) => (
          <li key={o}>{sharedField(o, r.ageThreshold)}</li>
        ))}
        {history ? <li>{history}</li> : null}
      </ul>
      <p>
        {r.use === 'once' ? 'One visit' : 'Ongoing'} · {shareDuration(r.durationSeconds)}
      </p>
      <p>{r.updates === 'follow_updates' ? 'Includes updates' : 'Ask again after changes'}</p>
      {r.necessity ? <p>{r.necessity}</p> : null}
      <p>{r.retention}</p>
      {r.alternative ? <p>{r.alternative}</p> : null}
    </>
  );
}

export function ProfileCustomer({
  api,
  request,
  onFinish,
  kiosk = false,
  parentCancels = false,
}: CustomerProps) {
  const [rotated, rotate] = useState(false);
  const [busy, pending] = useState(false);
  const [failed, fail] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const finish = useRef(onFinish);
  finish.current = onFinish;
  const active = useRef(true);
  const run = useRef<AbortController | null>(null);
  const end = useRef<((result: CustomerEnd) => void) | null>(null);
  const { attemptId, termsDigest, expiresAt } = request;

  useEffect(() => {
    active.current = true;
    function complete(result: CustomerEnd) {
      if (!active.current) return;
      active.current = false;
      run.current?.abort();
      run.current = null;
      setCode(null);
      rotate(false);
      if (result === 'cancel' && !parentCancels) {
        // Offline cancellation cannot reopen this sheet. The server also expires its bound attempt.
        void api
          .profileCustomer(attemptId, { operation: 'cancel' })
          .catch((error: unknown) => void error);
      }
      finish.current(result);
    }
    end.current = complete;
    const cancel = () => complete('cancel');
    const hide = () => {
      if (document.hidden) cancel();
    };
    const timeout = setTimeout(cancel, Math.min(90000, Math.max(0, expiresAt - Date.now())));
    window.addEventListener('offline', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(timeout);
      active.current = false;
      run.current?.abort();
      run.current = null;
      end.current = null;
      window.removeEventListener('offline', cancel);
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [api, attemptId, expiresAt, parentCancels]);

  async function answer(operation: 'handoff' | 'decline') {
    if (run.current || !active.current) return;
    const current = new AbortController();
    run.current = current;
    fail(false);
    pending(true);
    try {
      const step = await api.profileCustomer(attemptId, { operation, termsDigest }, current.signal);
      if (!active.current || current.signal.aborted) return;
      if (step.step === 'stopped') end.current?.('desk');
      else if (operation === 'handoff' && step.expiresAt === expiresAt) setCode(step.locator);
      else end.current?.('cancel');
    } catch {
      if (active.current && !current.signal.aborted) fail(true);
    } finally {
      if (current === run.current) {
        run.current = null;
        pending(false);
      }
    }
  }
  return (
    <div className="profile-customer" data-rotated={rotated ? '' : undefined}>
      <PanelShell
        title={code ? 'Confirm on your phone' : 'Share details?'}
        onBack={() => end.current?.('cancel')}
        testId="profile-customer"
        focusKey={code ? 'private' : 'request'}
        aside={
          kiosk ? null : (
            <button
              type="button"
              className="ssheet-back"
              aria-label="Rotate screen"
              aria-pressed={rotated}
              onClick={() => rotate((old) => !old)}
            >
              <RotateCw aria-hidden />
            </button>
          )
        }
        foot={
          code ? (
            <SheetButton onClick={() => end.current?.('refresh')}>Done</SheetButton>
          ) : (
            <div className="kpanel-foot" data-pair="">
              <SheetButton tone="quiet" disabled={busy} onClick={() => void answer('decline')}>
                Decline
              </SheetButton>
              <SheetButton disabled={busy} onClick={() => void answer('handoff')}>
                Accept
              </SheetButton>
            </div>
          )
        }
      >
        <div className="profile-request">
          {code ? (
            <>
              <p>Scan while signed in to PassBook.</p>
              <QrTile
                label="Confirm this visit"
                value={`${location.origin}/account#visit=${code}`}
              />
            </>
          ) : (
            <RequestedTerms request={request} />
          )}
          {failed ? <SheetNote>Couldn’t confirm. Try again or go to the desk.</SheetNote> : null}
        </div>
      </PanelShell>
    </div>
  );
}
