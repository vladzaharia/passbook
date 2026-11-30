import { ShieldCheck, TriangleAlert } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { SCAN_COPY, scanLine } from '../../../shared/copy/scan.ts';
import { SCAN_HELP_COPY as HELP } from '../../../shared/copy/scan-help.ts';
import { SCAN_TRAY_COPY as COPY } from '../../../shared/copy/scan-tray.ts';
import { requestStepUp } from '../../lib/step-up.ts';
import { CODE_LENGTH } from '../../ui/code-field.tsx';
import { type PinNote, pinSpent } from '../machine/fail.ts';
import {
  type Approver,
  Avatar,
  ManagerList,
  ManagerRow,
  PinDots,
  roleLabel,
} from '../result/approval-parts.tsx';
import { usePinDraft } from '../result/use-pin-draft.ts';
import { SCAN_TIMING } from '../timing.ts';
import { Keypad } from './keypad.tsx';
import { Tray } from './tray.tsx';
import './pin-sheet.css';

/** An admin has no PIN: the step-up sheet loads on demand. */
const StepUpDialog = lazy(() =>
  import('../../ui/step-up-dialog.tsx').then((m) => ({ default: m.StepUpDialog })),
);

/** A keyed PIN is dropped after this long with no key. */
const IDLE_MS = 30_000;
/** A lockout with no Retry-After: the person window. */
const LOCK_MS = 300_000;

/** "3 min" (rounded up, at least 1), or "1 hour" from 60. */
export function waitLine(ms: number): string {
  const n = Math.max(1, Math.ceil(ms / 60_000));
  return n >= 60 ? '1 hour' : `${n} min`;
}

export const noteLine = (note: PinNote | undefined, code: boolean) => {
  if (!note) return undefined;
  if ('unreachable' in note) return COPY.pin.unreachable;
  const copy = code ? SCAN_COPY.managerCode : null;
  const locked = copy ? copy.locked : SCAN_COPY.boot.pinLocked;
  if ('locked' in note) return scanLine(locked, { wait: waitLine(note.retryAfterMs ?? LOCK_MS) });
  const wrong = copy ? copy.wrong : SCAN_COPY.boot.wrongPin;
  return note.triesLeft > 0
    ? scanLine(wrong, { n: note.triesLeft })
    : scanLine(locked, { wait: waitLine(LOCK_MS) });
};

/** The last manager who approved, so the next PIN starts from them. Memory only; a reload forgets. */
let lastApprover: string | undefined;

/** `Approve as` rows. Props only: whoever wires the data hands in the rows and the callbacks. */
export interface PinSheetApprovers {
  rows: { id: string; label: string; role?: string | undefined }[];
  onPick: (id: string) => void;
  onUsePin: () => void;
  onCancel: () => void;
}

export type PinSheetMode = 'manager' | 'your-pin' | 'confirm';

export interface PinSheetProps {
  /** `manager` (default): a Manager's PIN. `your-pin`: the approver's own. `confirm`: freshness. */
  mode?: PinSheetMode;
  /** Replaces the mode's title (a role unlock asks for a Manager PIN). */
  title?: string | undefined;
  /** The line under the title in `your-pin` and `confirm`: what the PIN is for. */
  line?: string | undefined;
  /** What the PIN approves: "Redeem 1 Free coffee". */
  action?: string | undefined;
  /** Whose pass it is: "Anna Popescu · Coffee card". The card behind is only a band. */
  who?: string | undefined;
  managers?: Approver[];
  /** Staff sign-in is off: six digits alone find the manager. */
  code?: boolean;
  /** Desk staff may approve too. */
  desk?: boolean;
  /** An admin has no PIN: they get the step-up sheet. */
  principal?: 'staff' | 'admin';
  /** The last PIN was refused: the tries left, or locked. */
  note?: PinNote | undefined;
  /** The PIN is with the server. */
  busy?: boolean;
  testId?: string;
  /** Back to `Approve as`; set by PinSheet when it showed that step. */
  onBack?: (() => void) | undefined;
  onApprove: (staffId: string | undefined, pin: string) => void;
  onCancel: () => void;
}

/** Staff entries only: Kiosk and Screen entries take `PinSheetProps`, which has no slot. */
export interface StaffPinSheetProps extends PinSheetProps {
  approvers?: PinSheetApprovers | undefined;
}

const titleOf = (mode: PinSheetMode, code: boolean, desk: boolean) =>
  mode === 'your-pin'
    ? HELP.pin.yourPin
    : mode === 'confirm'
      ? HELP.pin.confirmItsYou
      : code
        ? desk
          ? SCAN_COPY.managerCode.titleDesk
          : SCAN_COPY.managerCode.title
        : COPY.pin.title;

/** `Approve as`: who the device is bound to may approve in their name, no PIN. */
function ApproveAs({
  approvers,
  onUsePin,
}: {
  approvers: PinSheetApprovers;
  onUsePin: () => void;
}) {
  return (
    <Tray label={HELP.pin.approveAs} onClose={approvers.onCancel} testId="scan-approve-as">
      <fieldset className="scan-tray-body scan-pin" aria-label={HELP.pin.approveAs}>
        <p className="scan-pin-title">{HELP.pin.approveAs}</p>
        <div className="scan-pin-list">
          {approvers.rows.map((r) => (
            <button
              key={r.id}
              type="button"
              className="scan-pin-pick"
              onClick={() => approvers.onPick(r.id)}
            >
              <Avatar name={r.label} />
              <span>
                <span className="scan-pin-name">{r.label}</span>
                <span className="scan-pin-role">{roleLabel(r.role)}</span>
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      <button type="button" className="scan-tray-btn" onClick={onUsePin}>
        {HELP.requester.usePin}
      </button>
      <button type="button" className="scan-tray-btn" onClick={approvers.onCancel}>
        {SCAN_COPY.actions.cancel}
      </button>
    </Tray>
  );
}

/** The one PIN sheet: title, dots, Keypad, a line, wrong PIN and lockout. */
export function PinSheet(props: StaffPinSheetProps) {
  const [usePin, setUsePin] = useState(false);
  if (props.principal === 'admin') return <AdminStepUp {...props} />;
  const { approvers } = props;
  if (approvers && !usePin)
    return (
      <ApproveAs
        approvers={approvers}
        onUsePin={() => {
          approvers.onUsePin();
          setUsePin(true);
        }}
      />
    );
  return <PinPad {...props} onBack={approvers ? () => setUsePin(false) : undefined} />;
}

/** An admin has no PIN: opening the sheet asks for the step-up; confirming leaves for Polaris ID. */
function AdminStepUp({ onApprove, onCancel }: PinSheetProps) {
  useEffect(() => {
    requestStepUp(undefined);
  }, []);
  return (
    <Suspense>
      <StepUpDialog size="sheet" onConfirm={() => onApprove(undefined, '')} onDismiss={onCancel} />
    </Suspense>
  );
}

/** The Kiosk and Screen entry: no `Approve as` slot, in the type or at run time. */
export function KioskPinSheet(props: PinSheetProps) {
  return <PinPad {...props} />;
}

/**
 * The digits are never in state, storage, the DOM or a log (`usePinDraft`). Under 640 only the
 * keys on the screen enter them: a reader's burst of digits and Enter is a scan, for the wedge
 * source to take, never six wrong PINs. From 640 up (consoles) a keyboard types them too; the PIN
 * sends itself at the sixth digit, so Enter has nothing to add. A refusal clears them and shows the tries
 * left, a lockout shows how long, and nothing is retried here.
 */
function PinPad({
  mode = 'manager',
  title: given,
  line: context,
  action,
  who,
  managers: all = [],
  code: staffless = false,
  desk = false,
  note,
  busy = false,
  testId = 'scan-approval',
  onBack,
  onApprove,
  onCancel,
}: PinSheetProps) {
  // Your own PIN and Confirm it's you name no manager: the signed-in person is the one asked.
  const own = mode !== 'manager';
  const managers = own ? [] : all;
  const code = own || staffless;
  const [staffId, setStaffId] = useState<string | undefined>(() =>
    managers.length === 1
      ? managers[0]?.id
      : managers.some((m) => m.id === lastApprover)
        ? lastApprover
        : undefined,
  );
  const [choosing, setChoosing] = useState(!code && managers.length > 1 && staffId === undefined);
  const [sent, setSent] = useState(false);
  const [shakes, setShakes] = useState(0);
  const [cleared, setCleared] = useState(false);
  const manager = managers.find((m) => m.id === staffId);
  // A lockout ends on its own: the keys come back when the wait is over.
  const [served, setServed] = useState(false);
  const locked = pinSpent(note) && !served;
  const empty = !code && managers.length === 0;
  const idle = busy || sent || locked || choosing || (!code && !manager);
  const pin = usePinDraft({
    length: CODE_LENGTH,
    idleMs: IDLE_MS,
    disabled: idle,
    onCleared: () => setCleared(true),
    onFull: (digits) => {
      setSent(true);
      if (managers.length > 1) lastApprover = staffId;
      onApprove(code ? undefined : staffId, digits);
    },
  });
  // A refused PIN is already gone: the dots shake and the keys are free again.
  const noteKey = note ? JSON.stringify(note) : '';
  const noteRef = useRef(note);
  noteRef.current = note;
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the note's content, not its identity
  useEffect(() => {
    const note = noteRef.current;
    if (!note) return;
    setSent(false);
    setServed(false);
    setShakes((n) => n + 1);
    if (!pinSpent(note)) return;
    const wait = 'locked' in note ? (note.retryAfterMs ?? LOCK_MS) : LOCK_MS;
    const timer = setTimeout(() => setServed(true), wait);
    return () => clearTimeout(timer);
  }, [noteKey]);
  // Answered with no PIN note (a toast elsewhere): the keys are free again.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) setSent(false);
    wasBusy.current = busy;
  }, [busy]);
  // A PIN that is sent and never answered (nothing took it) frees the keys again.
  useEffect(() => {
    if (!sent || busy) return;
    const timer = setTimeout(() => setSent(false), SCAN_TIMING.LOOKUP_TIMEOUT + 2000);
    return () => clearTimeout(timer);
  }, [sent, busy]);
  const line = served ? undefined : noteLine(note, staffless);
  const full = busy || sent;
  const status = full
    ? COPY.pin.checking
    : pin.count > 0
      ? scanLine(COPY.pin.count, { n: pin.count, len: CODE_LENGTH })
      : cleared
        ? COPY.pin.cleared
        : '';
  const title = given ?? titleOf(mode, staffless && !own, desk);
  const digit = (d: string) => {
    setCleared(false);
    pin.push(d);
  };
  // Desk, operator and monitor consoles have a physical keyboard; wedge readers sit on handhelds.
  useEffect(() => {
    if (idle || empty || !window.matchMedia?.('(min-width: 640px)').matches) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^\d$/.test(e.key)) digit(e.key);
      else if (e.key === 'Backspace') pin.pop();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const close = () => {
    if (!busy) onCancel();
  };
  return (
    <Tray
      label={title}
      onClose={close}
      height={614}
      testId={testId}
      onEscapeKeyDown={(e) => busy && e.preventDefault()}
    >
      <fieldset className="scan-tray-body scan-pin" aria-label={title}>
        <div className="scan-pin-head">
          <span className="scan-pin-tile" aria-hidden>
            <ShieldCheck size={28} />
          </span>
          <div>
            <p className="scan-pin-title">{title}</p>
            {who ? <p className="scan-pin-who">{who}</p> : null}
            <p className="scan-pin-sub">
              {own
                ? context
                : (context ??
                  scanLine(COPY.pin.approves, { action: action ?? COPY.pin.thisAction }))}
            </p>
          </div>
        </div>
        {choosing ? (
          <ManagerList
            managers={managers}
            value={staffId}
            onPick={(id) => {
              // Digits keyed for one manager are never sent under another.
              pin.clear();
              setStaffId(id);
              setChoosing(false);
            }}
          />
        ) : empty ? (
          <p className="scan-pin-note" role="alert" data-invalid="">
            <TriangleAlert aria-hidden size={18} />
            {COPY.pin.noManagers}
          </p>
        ) : (
          <>
            {!code && manager ? (
              <ManagerRow
                manager={manager}
                disabled={full}
                onChange={
                  managers.length > 1
                    ? () => {
                        pin.clear();
                        setChoosing(true);
                      }
                    : undefined
                }
              />
            ) : null}
            <PinDots
              count={full ? CODE_LENGTH : pin.count}
              length={CODE_LENGTH}
              shake={shakes}
              invalid={line !== undefined}
            />
            <Keypad disabled={idle} onDigit={digit} onDelete={pin.pop} />
            <p className="scan-pin-note" role="alert" data-invalid={line ? '' : undefined}>
              {line ? <TriangleAlert aria-hidden size={18} /> : null}
              {line ?? ''}
            </p>
          </>
        )}
        <p className="scan-sr" role="status" aria-live="polite">
          {status}
        </p>
      </fieldset>
      {onBack ? (
        <button type="button" className="scan-tray-btn" disabled={busy} onClick={onBack}>
          {SCAN_COPY.actions.back}
        </button>
      ) : null}
      <button type="button" className="scan-tray-btn" disabled={busy} onClick={onCancel}>
        {SCAN_COPY.actions.cancel}
      </button>
    </Tray>
  );
}
