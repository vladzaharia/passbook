import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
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
import { SheetButton } from '../../staff-sheet/sheet-frame.tsx';
import { ProfileDeskReview } from './profile-desk-review.tsx';
import { useDeskSession } from './use-desk-session.ts';
import './profile-desk.css';

type Challenge = z.infer<typeof DeskChallengeResultSchema>;
type DeskCase = z.infer<typeof DeskCaseSchema>;
type Result = { step: 'continue'; continuation: string } | { step: 'cancel' };

function ReviewButton({
  children,
  disabled,
  onClick,
  variant,
}: {
  children: ReactNode;
  disabled: boolean;
  onClick: () => void;
  variant?: 'outline';
}) {
  return (
    <SheetButton tone={variant ? 'quiet' : 'primary'} disabled={disabled} onClick={onClick}>
      {children}
    </SheetButton>
  );
}
export function ProfileDesk({
  api,
  preflight,
  approval,
  confirmedTap,
  claims,
  onFinish,
}: {
  api: ScanApi;
  preflight: Pick<ProfilePreflight, 'actionId' | 'idempotencyKey'>;
  approval?: { overrideId: string };
  confirmedTap?: { idempotencyKey: string; presentation: string };
  claims?: InputClaims;
  onFinish: (result: Result) => void;
}) {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [deskCase, setDeskCase] = useState<DeskCase | null>(null);
  const [cardReview, setCardReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invitationId, setInvitationId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const panel = useRef<HTMLElement>(null);
  const stage = !approval
    ? null
    : invitationId
      ? 'New sharing request'
      : deskCase
        ? 'Review choices'
        : challenge
          ? 'Customer confirmation'
          : 'Manager approved';
  useLayoutEffect(() => {
    if (stage) panel.current?.focus({ preventScroll: true });
  }, [stage]);
  const challengeKey = useRef(scanId());
  const openKey = useRef(scanId());
  const resolveKey = useRef(scanId());
  const { session, watch, finish, cancel: close } = useDeskSession(api, onFinish);
  const Action = approval ? ReviewButton : Button;
  async function start() {
    setBusy(true);
    setMessage('');
    const { signal } = session.current;
    try {
      const value = await api.createProfileDeskChallenge(
        {
          ...(approval ? { approval } : {}),
          idempotencyKey: challengeKey.current,
          actionId: preflight.actionId,
          admissionOperationKey: preflight.idempotencyKey,
        },
        { signal },
      );
      if (watch({ challengeId: value.challengeId }, signal)) setChallenge(value);
    } catch {
      if (!signal.aborted) setMessage('Could not start the desk request.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function open() {
    if (!challenge) return;
    setBusy(true);
    setMessage('');
    const { signal } = session.current;
    try {
      const value = await api.openProfileDesk(
        {
          challengeId: challenge.challengeId,
          idempotencyKey: openKey.current,
          ...(approval ? { approval } : {}),
        },
        { signal },
      );
      if (watch(value, signal)) setDeskCase(value);
    } catch (error) {
      if (!signal.aborted)
        setMessage(
          error instanceof ScanApiError && error.status === 404
            ? 'Waiting for confirmation.'
            : 'Could not open the desk request.',
        );
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function resolve(action: 'reset' | 'skip') {
    if (!deskCase) return;
    setBusy(true);
    setMessage('');
    const { signal } = session.current;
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
        { signal },
      );
      if (value.step === 'continue') {
        if (!signal.aborted) finish(value);
      } else if (value.step === 'reopen') {
        if (!watch({ invitationId: value.invitationId }, signal)) return;
        setInvitationId(value.invitationId);
        setDeskCase(null);
        setMessage('');
      } else if (!signal.aborted) finish({ step: 'cancel' });
    } catch {
      if (!signal.aborted) setMessage('Could not resolve the desk request.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function cancel() {
    setBusy(true);
    const { signal } = session.current;
    try {
      await close();
    } catch {
      if (signal.aborted) return;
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
          confirmedTap={confirmedTap}
          actionId={preflight.actionId}
          scope={deskCase}
          onFinish={finish}
        />
      </section>
    );
  return (
    <section
      className="profile-desk"
      ref={panel}
      tabIndex={approval ? -1 : undefined}
      aria-label={stage ?? 'Desk request'}
    >
      {approval ? null : <h3>Desk request</h3>}
      {!challenge ? (
        <Action disabled={busy} onClick={() => void start()}>
          {approval ? 'Get customer confirmation' : 'Start'}
        </Action>
      ) : null}
      {challenge && !deskCase && !invitationId ? (
        <>
          <div className="profile-desk-qr">
            <QrTile
              value={`${location.origin}/account#desk=${challenge.locator}`}
              label="Open sharing review"
            />
          </div>
          {approval ? null : (
            <>
              <p>Desk code</p>
              <code className="profile-desk-code">{challenge.locator}</code>
            </>
          )}
          <p>
            Expires{' '}
            {new Date(challenge.expiresAt).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            })}
          </p>
          <Action disabled={busy} onClick={() => void open()}>
            Check confirmation
          </Action>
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
            {claims && (!approval || confirmedTap) && deskCase.choices.includes('card') ? (
              <Action disabled={busy} onClick={() => setCardReview(true)}>
                Add to this card only
              </Action>
            ) : null}
            {deskCase.choices.includes('reset') ? (
              <Action disabled={busy} onClick={() => void resolve('reset')}>
                Ask again
              </Action>
            ) : null}
            {deskCase.choices.includes('skip') ? (
              <Action disabled={busy} onClick={() => void resolve('skip')}>
                Skip once
              </Action>
            ) : null}
          </div>
        </>
      ) : null}
      {invitationId && !busy ? (
        <ProfileDeskReview api={api} invitationId={invitationId} onFinish={finish} />
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <Action variant="outline" disabled={busy} onClick={() => void cancel()}>
        Cancel
      </Action>
    </section>
  );
}
