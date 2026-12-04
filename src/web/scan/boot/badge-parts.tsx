import { ChevronRight, Nfc, ScanLine, TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import type { BadgeLine } from './use-badge-sign-in.ts';
import './badge-sign-in.css';

/** One sheet choice: an icon tile, a label and a chevron. */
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
    <button type="button" className="scan-pick" onClick={onClick} data-testid={testId}>
      <span className="scan-pick-icon" aria-hidden>
        {icon}
      </span>
      <span className="scan-pick-label">{label}</span>
      <ChevronRight aria-hidden size={20} className="scan-pick-go" />
    </button>
  );
}

/** Listening for a badge: three rings over the accent tile, the camera and NFC beneath. */
export function ListenPulse({ checking = false }: { checking?: boolean }) {
  return (
    <div className="scan-listen" data-checking={checking ? '' : undefined} aria-hidden>
      <div className="scan-listen-rings">
        <i />
        <i />
        <i />
        <span className="scan-listen-tile">
          <ScanLine size={30} />
        </span>
      </div>
      <span className="scan-listen-src">
        <ScanLine size={18} />
        <Nfc size={18} />
      </span>
    </div>
  );
}

/** A one-line note: gold for a code to wait out, red for a refusal. */
export function BadgeNote({ line }: { line: BadgeLine | null }) {
  return (
    <p className="scan-badge-note" role="alert" data-tone={line?.tone} hidden={!line}>
      {line ? <TriangleAlert aria-hidden size={18} /> : null}
      {line?.text ?? ''}
    </p>
  );
}

/** The challenge's time on the tray edge (60 s unless `ms`). It drains by CSS from `at`; the server keeps the time. */
export function ChallengeBar({ at, ms = BADGE_LIMITS.challengeMs }: { at: number; ms?: number }) {
  const [shown] = useState(() => Date.now());
  const left = Math.max(0, ms - Math.max(0, shown - at));
  return (
    <div className="scan-challenge" aria-hidden>
      <span
        key={at}
        style={{
          animationDuration: `${ms}ms`,
          animationDelay: `${left - ms}ms`,
        }}
      />
    </div>
  );
}
