import { Check, KeyRound, Navigation, ShieldAlert, X } from 'lucide-react';
import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import {
  ASSURANCE_LEVEL_LABEL,
  SCAN_BADGE_COPY as COPY,
} from '../../../shared/copy/scan-badges.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { Button } from '../../ui/button.tsx';
import { fill } from '../ui/copy.ts';
import { clock, useCountdown } from './coming-ring.tsx';
import '../boot/badge-sign-in.css';
import './coming.css';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

/**
 * A request rung on a responder's device. When the decision needs more than this session holds,
 * the card says which level and offers Enter PIN (a badge-PIN step-up) or Go to device (D14).
 */
export function RequestCard({
  name,
  device,
  action,
  until,
  needs,
  busy = false,
  onApprove,
  onDecline,
  onPin,
  onGo,
  now,
}: {
  name: string;
  device: string;
  /** The server's summary: "3 guest entries". */
  action: string;
  until: number;
  /** Set when this session is below the level the request needs. */
  needs?: AssuranceLevel | undefined;
  busy?: boolean;
  onApprove: () => void;
  onDecline: () => void;
  onPin: () => void;
  onGo: () => void;
  now?: () => number;
}) {
  const secs = useCountdown(until, now);
  return (
    <article
      className="scan-req"
      data-needs={needs ? '' : undefined}
      data-testid="scan-request-card"
      aria-label={fill(COPY.approveSummary, { summary: action })}
    >
      <header className="scan-req-head">
        <span className="scan-req-avatar" aria-hidden>
          {initials(name)}
        </span>
        <span className="scan-req-who">
          <b>{name}</b>
          <span>{device}</span>
        </span>
        <span className="scan-req-time" role="timer">
          {clock(secs)}
        </span>
      </header>
      <p className="scan-req-title">{fill(COPY.approveSummary, { summary: action })}</p>
      {needs ? (
        <>
          <p className="scan-badge-note" data-tone="warn">
            <ShieldAlert aria-hidden size={18} />
            {fill(COPY.needsLevel, { level: ASSURANCE_LEVEL_LABEL[needs] })}
          </p>
          <div className="scan-req-row">
            <Button size="lg" disabled={busy} onClick={onPin} data-testid="scan-request-pin">
              <KeyRound aria-hidden size={18} />
              {COPY.pinAction}
            </Button>
            <Button size="lg" variant="outline" disabled={busy} onClick={onGo}>
              <Navigation aria-hidden size={18} />
              {COPY.goToDevice}
            </Button>
          </div>
        </>
      ) : (
        <div className="scan-req-row">
          <Button size="lg" disabled={busy} onClick={onApprove}>
            <Check aria-hidden size={18} />
            {SCAN_HELP_COPY.inbox.approve}
          </Button>
          <Button size="lg" variant="outline" disabled={busy} onClick={onDecline}>
            <X aria-hidden size={18} />
            {SCAN_HELP_COPY.inbox.deny}
          </Button>
        </div>
      )}
    </article>
  );
}

/** After Go to device: where to walk, who waits, and the 5:00 the requester also sees. */
export function GoingCard({
  device,
  name,
  until,
  now,
}: {
  device: string;
  name: string;
  until: number;
  now?: () => number;
}) {
  const secs = useCountdown(until, now);
  return (
    <div className="scan-going" role="status" data-testid="scan-going-card">
      <span className="scan-going-icon" aria-hidden>
        <Navigation size={20} />
      </span>
      <span className="scan-going-text">
        <b>{fill(COPY.goToNamed, { device })}</b>
        <span>{fill(COPY.isWaiting, { name })}</span>
      </span>
      <span className="scan-req-time" role="timer">
        {clock(secs)}
      </span>
    </div>
  );
}
