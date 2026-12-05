import {
  Loader,
  MapPin,
  RectangleEllipsis,
  ShieldAlert,
  ShieldCheck,
  ShieldUser,
  ShieldX,
} from 'lucide-react';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { Button } from '../../ui/button.tsx';
import { fill } from '../ui/copy.ts';
import { ComingRing } from './coming-ring.tsx';
import type { RequesterHelp } from './requester.ts';
import './ask-help.css';

const C = SCAN_HELP_COPY.requester;

/**
 * Ask a manager, and where the request stands. One component for the handheld dock and the
 * console card. It names no one: the hold on screen says whose pass it is, and a new scan ends the ask.
 */
export function AskHelp({
  help,
  onPin,
  badges,
}: {
  help: RequesterHelp;
  /** Opens the PIN path: the way out when nobody answers. */
  onPin: () => void;
  /** Badges are on: with nobody to answer, a manager's badge here is the way (the dock offers it). */
  badges?: boolean | undefined;
}) {
  const { stage } = help;
  if (stage.s === 'none' && badges)
    return (
      <div className="scan-ask scan-ask-here" data-stage="none" data-testid="scan-ask-here">
        <p role="status">
          <MapPin aria-hidden size={20} />
          {SCAN_BADGE_COPY.needsManagerHere}
        </p>
      </div>
    );
  if (stage.s === 'claimed' && stage.coming)
    return (
      <div className="scan-ask scan-ask-coming" data-stage="coming" data-testid="scan-ask-coming">
        <p role="status" aria-live="polite">
          {fill(SCAN_BADGE_COPY.isComing, { name: stage.coming.name })}
        </p>
        <ComingRing until={stage.coming.until} />
        <Button size="lg" variant="outline" disabled={help.busy} onClick={help.cancel}>
          {C.cancel}
        </Button>
      </div>
    );
  if (stage.s === 'idle')
    return (
      <Button
        size="lg"
        variant="outline"
        data-testid="scan-ask-manager"
        disabled={help.busy}
        onClick={help.ask}
      >
        <ShieldUser aria-hidden size={18} />
        {C.ask}
      </Button>
    );
  if (stage.s === 'none')
    return (
      <p className="scan-ask" data-stage="none" data-testid="scan-ask-none">
        <ShieldAlert aria-hidden size={18} />
        {C.noManager}
      </p>
    );
  const live = stage.s === 'waiting' || stage.s === 'claimed';
  const line =
    stage.s === 'waiting'
      ? C.waiting
      : stage.s === 'claimed'
        ? C.claimed
        : stage.s === 'redeeming'
          ? C.redeeming
          : stage.s === 'approved'
            ? C.approved
            : stage.s === 'denied'
              ? stage.reason
                ? `${C.denied}. ${SCAN_HELP_COPY.denyWhy[stage.reason]}`
                : C.denied
              : stage.s === 'cancelled'
                ? C.cancelled
                : C.expired;
  const Icon =
    stage.s === 'approved'
      ? ShieldCheck
      : stage.s === 'denied' || stage.s === 'expired'
        ? ShieldX
        : Loader;
  return (
    <div className="scan-ask" data-stage={stage.s} data-testid="scan-ask-state">
      <p role="status" aria-live="polite">
        <Icon aria-hidden size={18} data-spin={live || stage.s === 'redeeming' ? '' : undefined} />
        {line}
      </p>
      {live ? (
        <Button size="lg" variant="outline" disabled={help.busy} onClick={help.cancel}>
          {C.cancel}
        </Button>
      ) : null}
      {stage.s === 'expired' || stage.s === 'denied' || stage.s === 'cancelled' ? (
        <div className="scan-ask-row">
          {stage.s !== 'denied' ? (
            <Button size="lg" variant="outline" disabled={help.busy} onClick={help.ask}>
              {C.askAgain}
            </Button>
          ) : null}
          <Button size="lg" variant="outline" onClick={onPin}>
            <RectangleEllipsis aria-hidden size={18} />
            {SCAN_COPY.actions.managerPin}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
