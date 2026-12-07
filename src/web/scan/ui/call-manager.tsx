import { useEffect, useRef, useState } from 'react';
import { BRAND } from '@/generated/brand-marks/greenlight.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { BrandMark } from '../../ui/brand-mark.tsx';
import { type CallManagerHandle, callLine } from '../help/use-call-manager.ts';
import './call-manager.css';

const C = SCAN_HELP_COPY.requester;
/** A second tap this soon after the send is a double-tap, not a cancel. */
const SEND_GUARD_MS = 1000;

/**
 * Call manager in the input bar: a round button left of the mode toggle. While a call is open a
 * pill grows out of it and the other bar controls step aside; the pill says where the call stands
 * and a tap on it folds it back until the status changes. Tapping the button again cancels the
 * call (or dismisses "No manager online"), except in the first second after the send. The button itself never changes shape: the mark is
 * coloured while a call is open (pb-gl-on, the one Greenlight entrance), mono otherwise.
 */
export function CallManager({ status, name, busy, call, cancel }: CallManagerHandle) {
  const live = status !== 'idle';
  const [expanded, setExpanded] = useState(live);
  const [fillOn, setFillOn] = useState(false);
  const [said, setSaid] = useState('');
  const seen = useRef(status);
  const guarded = useRef(false);
  const guardTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // A new status opens the pill again, by itself.
  useEffect(() => {
    if (seen.current !== status) setExpanded(live);
    seen.current = status;
  }, [status, live]);
  useEffect(() => {
    if (!fillOn) return;
    const t = setTimeout(() => setFillOn(false), 900);
    return () => clearTimeout(t);
  }, [fillOn]);
  useEffect(() => () => clearTimeout(guardTimer.current), []);
  const lit = status === 'waiting' || status === 'claimed' || fillOn;
  const line = callLine(status, name);
  const label = live ? `${C.callManager}, ${line}` : C.callManager;
  const onButton = async () => {
    if (!live) {
      setSaid('');
      setFillOn(true);
      guarded.current = true;
      clearTimeout(guardTimer.current);
      guardTimer.current = setTimeout(() => {
        guarded.current = false;
      }, SEND_GUARD_MS);
      call();
      return;
    }
    if (guarded.current) return;
    if (await cancel()) setSaid(C.cancelled);
  };
  const fold = () => {
    setExpanded(false);
    buttonRef.current?.focus();
  };
  return (
    <span className="scan-cm-group" data-expanded={live && expanded ? 'true' : 'false'}>
      <span className="scan-sr" role="status" aria-live="polite">
        {live ? line : said}
      </span>
      {live ? (
        <button
          type="button"
          className="scan-cm-pill"
          data-testid="scan-call-pill"
          data-status={status}
          data-expanded={expanded ? 'true' : 'false'}
          aria-hidden={!expanded}
          tabIndex={expanded ? 0 : -1}
          aria-label={`${line}. ${C.collapse}`}
          onClick={fold}
        >
          <span aria-hidden>{line}</span>
        </button>
      ) : null}
      <button
        type="button"
        ref={buttonRef}
        className={lit ? 'scan-bar-btn scan-cm pb-gl-on' : 'scan-bar-btn scan-cm'}
        data-testid="scan-call-manager"
        data-status={status}
        aria-label={label}
        title={label}
        disabled={busy}
        onClick={() => void onButton()}
      >
        <span className="scan-cm-mark" aria-hidden>
          <BrandMark brand={BRAND} size={24} mono={!lit} />
        </span>
      </button>
    </span>
  );
}
