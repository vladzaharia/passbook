import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import type { ProfilePreflight } from '../../../../shared/contracts/scan-profile-checks.ts';
import type {
  DeskCaseSchema,
  DeskChallengeResultSchema,
} from '../../../../shared/contracts/scan-profile-desk.ts';
import { Button } from '../../../ui/index.ts';
import { QrTile } from '../../../ui/qr-tile.tsx';
import '../../../pass-card/barcode-loader.ts';
import { ScanApiError } from '../../api/errors.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { CardOnlyDesk } from '../../card-only/card-only-desk.tsx';
import type { InputClaims } from '../../input/claim.ts';
import { scanId } from '../../platform/id.ts';
import { ProfileDeskReview } from './profile-desk-review.tsx';
import './profile-desk.css';

type Challenge = z.infer<typeof DeskChallengeResultSchema>;
type DeskCase = z.infer<typeof DeskCaseSchema>;
type Result = { step: 'continue'; continuation: string } | { step: 'cancel' };

export function ProfileDesk({
  api,
  preflight,
  claims,
  onFinish,
}: {
  api: ScanApi;
  preflight: ProfilePreflight;
  claims?: InputClaims;
  onFinish: (result: Result) => void;
}) {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [deskCase, setDeskCase] = useState<DeskCase | null>(null);
  const [cardReview, setCardReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invitationId, setInvitationId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const challengeKey = useRef(scanId());
  const openKey = useRef(scanId());
  const resolveKey = useRef(scanId());
  const abort = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);
  async function start() {
    setBusy(true);
    setMessage('');
    try {
      const value = await api.createProfileDeskChallenge(
        {
          idempotencyKey: challengeKey.current,
          actionId: preflight.actionId,
          admissionOperationKey: preflight.idempotencyKey,
        },
        { signal: abort.current.signal },
      );
      if (!abort.current.signal.aborted) setChallenge(value);
    } catch {
      if (!abort.current.signal.aborted) setMessage('Could not start the desk request.');
    } finally {
      if (!abort.current.signal.aborted) setBusy(false);
    }
  }
  async function open() {
    if (!challenge) return;
    setBusy(true);
    setMessage('');
    try {
      const value = await api.openProfileDesk(
        { challengeId: challenge.challengeId, idempotencyKey: openKey.current },
        { signal: abort.current.signal },
      );
      if (!abort.current.signal.aborted) setDeskCase(value);
    } catch (error) {
      if (!abort.current.signal.aborted)
        setMessage(
          error instanceof ScanApiError && error.status === 404
            ? 'Waiting for confirmation.'
            : 'Could not open the desk request.',
        );
    } finally {
      if (!abort.current.signal.aborted) setBusy(false);
    }
  }
  async function resolve(action: 'reset' | 'skip') {
    if (!deskCase) return;
    setBusy(true);
    setMessage('');
    try {
      const value = await api.resolveProfileDesk(
        {
          caseId: deskCase.caseId,
          presentationId: deskCase.presentationId,
          expectedRevision: deskCase.revision,
          idempotencyKey: resolveKey.current,
          choice:
            action === 'skip'
              ? { action, reason: 'checked_in_person' }
              : { action, reason: 'reconsider' },
        },
        { signal: abort.current.signal },
      );
      if (abort.current.signal.aborted) return;
      if (value.step === 'continue') onFinish(value);
      else if (value.step === 'reopen') {
        setInvitationId(value.invitationId);
        setDeskCase(null);
        setMessage('');
      } else onFinish({ step: 'cancel' });
    } catch {
      if (!abort.current.signal.aborted) setMessage('Could not resolve the desk request.');
    } finally {
      if (!abort.current.signal.aborted) setBusy(false);
    }
  }
  async function cancel() {
    setBusy(true);
    try {
      if (invitationId) {
        await api.cancelProfileReset({ invitationId }, { signal: abort.current.signal });
        onFinish({ step: 'cancel' });
        return;
      }
      if (deskCase)
        await api.cancelProfileDesk({
          caseId: deskCase.caseId,
          presentationId: deskCase.presentationId,
          expectedRevision: deskCase.revision,
          idempotencyKey: scanId(),
        });
      else if (challenge)
        await api.cancelProfileDeskChallenge({
          challengeId: challenge.challengeId,
          idempotencyKey: scanId(),
        });
      onFinish({ step: 'cancel' });
    } catch {
      setMessage('Could not cancel the desk request.');
      setBusy(false);
    }
  }
  if (cardReview && deskCase && claims)
    return (
      <section className="profile-desk" aria-label="Desk request">
        <CardOnlyDesk
          api={api}
          claims={claims}
          actionId={preflight.actionId}
          scope={deskCase}
          onFinish={onFinish}
        />
      </section>
    );
  return (
    <section className="profile-desk" aria-label="Desk request">
      <h3>Desk request</h3>
      {!challenge ? (
        <Button disabled={busy} onClick={() => void start()}>
          Start
        </Button>
      ) : null}
      {challenge && !deskCase && !invitationId ? (
        <>
          <div className="profile-desk-qr">
            <QrTile
              value={`${location.origin}/account#desk=${challenge.locator}`}
              label="Open sharing review"
            />
          </div>
          <p>Desk code</p>
          <code className="profile-desk-code">{challenge.locator}</code>
          <p>
            Expires{' '}
            {new Date(challenge.expiresAt).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            })}
          </p>
          <Button disabled={busy} onClick={() => void open()}>
            Check confirmation
          </Button>
        </>
      ) : null}
      {deskCase ? (
        <>
          <p>
            Expires{' '}
            {new Date(deskCase.expiresAt).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            })}
          </p>
          <div className="profile-desk-actions">
            {claims && deskCase.choices.includes('card') ? (
              <Button disabled={busy} onClick={() => setCardReview(true)}>
                Add to this card only
              </Button>
            ) : null}
            {deskCase.choices.includes('reset') ? (
              <Button disabled={busy} onClick={() => void resolve('reset')}>
                Ask again
              </Button>
            ) : null}
            {deskCase.choices.includes('skip') ? (
              <Button disabled={busy} onClick={() => void resolve('skip')}>
                Skip once
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
      {invitationId && !busy ? (
        <ProfileDeskReview api={api} invitationId={invitationId} onFinish={onFinish} />
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <Button variant="outline" disabled={busy} onClick={() => void cancel()}>
        Cancel
      </Button>
    </section>
  );
}
