import { useEffect, useState } from 'react';
import { SCAN_COPY, scanLine } from '../../../shared/copy/scan.ts';
import { SCAN_TRAY_COPY as COPY } from '../../../shared/copy/scan-tray.ts';
import { CODE_LENGTH } from '../../ui/code-field.tsx';
import { type PinNote, pinSpent } from '../machine/fail.ts';
import { SCAN_TIMING } from '../timing.ts';
import type { Approver } from './approval-parts.tsx';
import { noteLine } from './approval-sheet.tsx';
import { usePinDraft } from './use-pin-draft.ts';

/** A keyed PIN is dropped after this long with no key. */
const IDLE_MS = 30_000;
/** A lockout with no Retry-After: the person window. */
const LOCK_MS = 300_000;

/** The last manager who approved, so the next PIN starts from them. Memory only; a reload forgets. */
let lastApprover: string | undefined;

/**
 * The state of one PIN entry, shared by the handheld tray and the operator's keypad: who approves,
 * the dots, a refusal's shake, a lockout that ends on its own, and a PIN nobody answered.
 */
export function useApprovalPin({
  managers,
  code,
  desk,
  note,
  busy,
  onApprove,
}: {
  managers: Approver[];
  code: boolean;
  desk: boolean;
  note: PinNote | undefined;
  busy: boolean;
  onApprove: (staffId: string | undefined, pin: string) => void;
}) {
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
  useEffect(() => {
    if (!note) return;
    setSent(false);
    setServed(false);
    setShakes((n) => n + 1);
    if (!pinSpent(note)) return;
    const wait = 'locked' in note ? (note.retryAfterMs ?? LOCK_MS) : LOCK_MS;
    const timer = setTimeout(() => setServed(true), wait);
    return () => clearTimeout(timer);
  }, [note]);
  // A PIN that is sent and never answered (nothing took it) frees the keys again.
  useEffect(() => {
    if (!sent || busy) return;
    const timer = setTimeout(() => setSent(false), SCAN_TIMING.LOOKUP_TIMEOUT + 2000);
    return () => clearTimeout(timer);
  }, [sent, busy]);
  const full = busy || sent;
  const status = full
    ? COPY.pin.checking
    : pin.count > 0
      ? scanLine(COPY.pin.count, { n: pin.count, len: CODE_LENGTH })
      : cleared
        ? COPY.pin.cleared
        : '';
  const title = code
    ? desk
      ? SCAN_COPY.managerCode.titleDesk
      : SCAN_COPY.managerCode.title
    : COPY.pin.title;
  return {
    staffId,
    setStaffId,
    choosing,
    setChoosing,
    manager,
    pin,
    shakes,
    full,
    idle,
    status,
    title,
    line: served ? undefined : noteLine(note, code),
    digit: (d: string) => {
      setCleared(false);
      pin.push(d);
    },
  };
}
