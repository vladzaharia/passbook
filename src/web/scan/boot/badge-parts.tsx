import { ChevronRight, Nfc, ScanLine } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { Button } from '../../ui/button.tsx';
import { Callout } from '../../ui/callout.tsx';
import { CheckingTicket, useCheckingSince } from '../ui/checking/checking-ticket.tsx';
import { badgeClock } from './use-badge-input.ts';
import type { BadgeLine } from './use-badge-sign-in.ts';
import './badge-sign-in.css';

/** One sheet choice on the kit button: an icon tile, a label and a chevron, at the scanner's size. */
export function PickRow({
  icon,
  label,
  onClick,
  testId,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <Button variant="ghost" className="scan-pick" onClick={onClick} data-testid={testId}>
      <span className="scan-pick-icon" aria-hidden>
        {icon}
      </span>
      <span className="scan-pick-label">{label}</span>
      <ChevronRight aria-hidden size={20} className="scan-pick-go" />
    </Button>
  );
}

/** Listening for a badge: three rings over the accent tile; the NFC glyph only while NFC is live. */
export function ListenPulse({
  checking = false,
  nfc = false,
}: {
  checking?: boolean;
  nfc?: boolean;
}) {
  const since = useCheckingSince(checking);
  return (
    <div className="scan-listen" data-checking={checking ? '' : undefined}>
      <div className="scan-listen-rings" aria-hidden={since === null || undefined}>
        {since !== null ? (
          <CheckingTicket since={since} glyph={nfc ? 'tag' : 'reader'} />
        ) : (
          <>
            <i />
            <i />
            <i />
            <span className="scan-listen-tile">
              <ScanLine size={30} />
            </span>
          </>
        )}
      </div>
      <span className="scan-listen-src" aria-hidden>
        <ScanLine size={18} />
        {nfc ? <Nfc size={18} data-testid="scan-badge-nfc" /> : null}
      </span>
    </div>
  );
}

/** A one-line note on the kit Callout: warning for a code to wait out, danger for a refusal. */
export function BadgeNote({ line }: { line: BadgeLine | null }) {
  return (
    <div className="scan-badge-note" aria-live="polite">
      {line ? (
        <Callout tone={line.tone === 'bad' ? 'danger' : 'warning'}>{line.text}</Callout>
      ) : null}
    </div>
  );
}

/** A PIN challenge or override timer on the tray edge: it drains by CSS to `until` (`ms` long, 60 s unless set); the server keeps time. */
export function ChallengeBar({
  until,
  ms = BADGE_LIMITS.challengeMs,
}: {
  until: number;
  ms?: number;
}) {
  const [shown] = useState(() => badgeClock.now());
  const left = Math.min(ms, Math.max(0, until - shown));
  return (
    <div className="scan-challenge" aria-hidden>
      <span
        key={until}
        style={{
          animationDuration: `${ms}ms`,
          animationDelay: `${left - ms}ms`,
        }}
      />
    </div>
  );
}
