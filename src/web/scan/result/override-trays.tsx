import { Check, KeyRound, ShieldCheck } from 'lucide-react';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { formatTime } from '../../lib/format.ts';
import { BadgeNote, ChallengeBar, ListenPulse } from '../boot/badge-parts.tsx';
import { fill } from '../ui/copy.ts';
import { Keypad } from '../ui/keypad.tsx';
import { Tray } from '../ui/tray.tsx';
import { PinDots } from './approval-parts.tsx';
import type { BadgeOverride, OverrideSummary } from './use-badge-override.ts';
import { usePinDraft } from './use-pin-draft.ts';
import '../boot/badge-sign-in.css';
import './approval-tray.css';
import './override.css';

const LENGTH = 6;
const IDLE_MS = 30_000;
const S = COPY.summary;

/** "Approve 3 guest entries?" over the server's words, never the device's own. */
export function SummaryBlock({ summary }: { summary: OverrideSummary }) {
  const rows: [string, string][] = [];
  if (summary.amount !== null)
    rows.push([
      S.amount,
      summary.max !== null
        ? fill(COPY.amountOf, { amount: summary.amount, max: summary.max })
        : String(summary.amount),
    ]);
  if (summary.reason) rows.push([S.reason, summary.reason]);
  if (summary.holder) rows.push([S.holder, summary.holder]);
  rows.push([S.device, summary.device]);
  return (
    <div className="scan-ovr-sum" data-testid="scan-override-summary">
      <p className="scan-ovr-title">{fill(COPY.approveSummary, { summary: summary.action })}</p>
      <dl className="scan-ovr-kv">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The summary as soon as the server sends it, the 2 min on the edge, and the badge pulse below. */
export function OverrideListenTray({ o }: { o: BadgeOverride }) {
  return (
    <Tray label={COPY.showBadge} onClose={o.close} testId="scan-override-listen">
      {o.summary ? <ChallengeBar until={o.until} ms={o.ms} /> : null}
      <div className="scan-tray-body">
        {o.summary ? <SummaryBlock summary={o.summary} /> : null}
        <ListenPulse checking={o.step !== 'listening'} />
        <p className="scan-ovr-show">{COPY.showBadge}</p>
        <BadgeNote line={o.line} />
      </div>
      <button type="button" className="scan-tray-btn" onClick={o.close}>
        {SCAN_COPY.actions.cancel}
      </button>
    </Tray>
  );
}

/** The manager's badge PIN: the summary stays, the read is a row, the digits never leave the draft. */
export function OverridePinTray({ o }: { o: BadgeOverride }) {
  const busy = o.step === 'checking' || !o.armed;
  const pin = usePinDraft({ length: LENGTH, idleMs: IDLE_MS, disabled: busy, onFull: o.submitPin });
  return (
    <Tray label={COPY.enterPin} onClose={o.close} height={640} testId="scan-override-pin">
      <ChallengeBar until={o.until} ms={o.ms} />
      <fieldset className="scan-tray-body scan-pin" aria-label={COPY.enterPin} data-secret-input>
        {o.summary ? (
          <p className="scan-ovr-title">
            {fill(COPY.approveSummary, { summary: o.summary.action })}
          </p>
        ) : null}
        <p className="scan-ovr-read">
          <KeyRound aria-hidden size={18} />
          <span>{COPY.badgeRead}</span>
          <Check aria-hidden size={18} className="scan-ovr-ok" />
        </p>
        <PinDots
          count={busy ? LENGTH : pin.count}
          length={LENGTH}
          shake={o.shake}
          invalid={o.shake > 0 && !busy}
        />
        <p className="scan-ovr-hint">{COPY.enterPin}</p>
        <Keypad disabled={busy} onDigit={pin.push} onDelete={pin.pop} />
        <BadgeNote line={o.line} />
      </fieldset>
      <button type="button" className="scan-tray-btn" disabled={busy} onClick={o.close}>
        {SCAN_COPY.actions.cancel}
      </button>
    </Tray>
  );
}

/**
 * The approval went through. The receipt names what, where and when; "Not me" shows only where
 * the device can send it.
 */
export function OverrideApproved({
  o,
  timeZone,
  onNotMe,
}: {
  o: BadgeOverride;
  timeZone?: string | undefined;
  onNotMe?: (() => void) | undefined;
}) {
  const summary = o.summary;
  return (
    <Tray label={COPY.approved} onClose={o.done} testId="scan-override-approved">
      <div className="scan-tray-body scan-ovr-done">
        <span className="scan-ovr-tick" aria-hidden>
          <ShieldCheck size={30} />
        </span>
        <p className="scan-ovr-title" role="status">
          {COPY.approved}
        </p>
        {summary && o.approvedAt !== null ? (
          <p className="scan-ovr-receipt">
            {fill(COPY.receipt, {
              summary: summary.action,
              device: summary.device,
              time: formatTime(o.approvedAt, timeZone),
            })}
          </p>
        ) : null}
      </div>
      <div className="scan-ovr-row">
        <button
          type="button"
          className="scan-tray-btn"
          data-variant="filled"
          data-testid="scan-override-done"
          onClick={o.done}
        >
          {SCAN_HANDHELD_COPY.sheet.done}
        </button>
        {onNotMe ? (
          <button type="button" className="scan-tray-btn" onClick={onNotMe}>
            {COPY.notMe}
          </button>
        ) : null}
      </div>
    </Tray>
  );
}

/** Whichever override tray the state calls for, or nothing. */
export function OverrideTrays({
  o,
  timeZone,
}: {
  o: BadgeOverride | undefined;
  timeZone?: string | undefined;
}) {
  if (!o) return null;
  if (o.view === 'listen') return <OverrideListenTray o={o} />;
  if (o.view === 'pin') return <OverridePinTray o={o} />;
  if (o.view === 'approved') return <OverrideApproved o={o} timeZone={timeZone} />;
  return null;
}
