import { KeyRound, RectangleEllipsis, ScanLine } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { BadgeNote } from '../boot/badge-parts.tsx';
import { AskHelp } from '../help/ask-help.tsx';
import type { RequesterHelp } from '../help/requester.ts';
import type { PinNote, ScanOutcome } from '../machine/types.ts';
import { useScanMachine } from '../machine/use-scan-machine.ts';
import type { Approver } from '../result/approval-parts.tsx';
import { ApprovalTray } from '../result/approval-tray.tsx';
import { OverrideTrays } from '../result/override-trays.tsx';
import type { BadgeOverride } from '../result/use-badge-override.ts';
import { ActionButton } from './action-button.tsx';

export interface DockApproval {
  managers: Approver[];
  code: boolean;
  approvals: 'managers' | 'desk';
  note?: PinNote | undefined;
  onApprove: (staffId: string | undefined, pin: string) => void;
  /** Ask a manager, when a manager is reachable. */
  help?: RequesterHelp | undefined;
  /** A manager's badge on this device, when badge sign-in is on: it leads (D12). */
  badge?: BadgeOverride | undefined;
  timeZone?: string | undefined;
}

const ids = new WeakMap<object, number>();
let issued = 0;
/** One number per outcome on screen: a different pass is a different approval. */
const idOf = (outcome: ScanOutcome): number => {
  const known = ids.get(outcome);
  if (known !== undefined) return known;
  issued += 1;
  ids.set(outcome, issued);
  return issued;
};

/** "Anna Popescu · Coffee card". */
const whoOf = (o: ScanOutcome): string | undefined => {
  const holder = o.display?.identity.holder || o.card?.title;
  const pass = o.card?.template.name ?? o.template?.name;
  return [holder, pass].filter(Boolean).join(' · ') || undefined;
};

/**
 * A `needs_approval` hold on a handheld. With badges on, Use badge leads, then Enter PIN and Ask a
 * manager; a refused badge leaves its line and the other two. Without badges, Manager PIN is the
 * primary. Done is the way out. With nobody who may approve, the dock says to ask an admin; Use badge stays, since a manager at the device can still use theirs and a refusal leaves it for another try.
 */
export function ApprovalDock(props: {
  outcome: ScanOutcome;
  approval: DockApproval;
  busy: boolean;
}) {
  // A scan that replaces the hold, from the camera or a reader, starts over: the tray closes and
  // whatever was keyed goes with it. A refused PIN keeps the same outcome.
  return <HeldApproval key={idOf(props.outcome)} {...props} />;
}

function HeldApproval({
  outcome,
  approval,
  busy,
}: {
  outcome: ScanOutcome;
  approval: DockApproval;
  busy: boolean;
}) {
  const { dispatch } = useScanMachine();
  const [open, setOpen] = useState(false);
  const badge = approval.badge;
  const nobody = !outcome.approvals || (!approval.code && approval.managers.length === 0);
  // With a PIN tray up the camera waits: a pass swung into view is not the one being approved, and
  // must not take the hold (or the digits) away. A reader's burst still is a scan. A badge listen
  // keeps the camera on: the badge is read through the runtime's claim.
  const keying = open || badge?.view === 'pin';
  useEffect(() => {
    if (!keying) return;
    dispatch({ type: 'overlay', open: 'settings' });
    return () => dispatch({ type: 'overlay', open: null });
  }, [keying, dispatch]);
  // A refused PIN brings the tray back with the tries left.
  useEffect(() => {
    if (approval.note) setOpen(true);
  }, [approval.note]);
  const leads = Boolean(badge);
  const pinLabel = badge
    ? SCAN_BADGE_COPY.pinAction
    : approval.code
      ? SCAN_COPY.managerCode.action
      : SCAN_COPY.actions.managerPin;
  return (
    <>
      {badge?.view === 'refused' ? <BadgeNote line={badge.line} /> : null}
      {leads ? (
        <ActionButton
          primary
          variant="filled"
          autoFocus
          className="scan-ovr-lead"
          aria-haspopup="dialog"
          data-testid="scan-override-badge"
          onClick={() => badge?.open()}
        >
          <ScanLine aria-hidden size={20} />
          {SCAN_BADGE_COPY.useBadge}
        </ActionButton>
      ) : null}
      {nobody ? (
        <p className="scan-dock-line">{SCAN_COPY.actions.askAdmin}</p>
      ) : (
        <ActionButton
          primary={!leads}
          variant={leads ? 'gray' : 'filled'}
          autoFocus={!leads}
          aria-haspopup="dialog"
          {...(leads ? { 'data-testid': 'dock-pin' } : {})}
          onClick={() => setOpen(true)}
        >
          {badge ? <KeyRound aria-hidden size={20} /> : <RectangleEllipsis aria-hidden size={20} />}
          {pinLabel}
        </ActionButton>
      )}
      {approval.help && outcome.approvals ? (
        <AskHelp help={approval.help} onPin={() => setOpen(true)} badges={Boolean(badge)} />
      ) : null}
      <ActionButton
        primary={nobody && !leads}
        variant={nobody && !leads ? 'filled' : 'gray'}
        shape={nobody && !leads ? undefined : 'fixed'}
        {...(nobody && !leads ? {} : { 'data-testid': 'dock-done' })}
        onClick={() => dispatch({ type: 'dismiss' })}
      >
        {SCAN_HANDHELD_COPY.sheet.done}
      </ActionButton>
      {open && !nobody ? (
        <ApprovalTray
          action={outcome.action?.label}
          who={whoOf(outcome)}
          managers={approval.managers}
          code={approval.code}
          desk={approval.approvals === 'desk'}
          note={approval.note}
          busy={busy}
          onApprove={approval.onApprove}
          onCancel={() => setOpen(false)}
        />
      ) : null}
      {!open ? <OverrideTrays o={badge} timeZone={approval.timeZone} /> : null}
    </>
  );
}
