import { Layers, Siren, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { BADGE_FACTORS } from '../../../../shared/contracts/assurance.ts';
import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { plural } from '../../../../shared/plural.ts';
import { CountUp } from '../../../ui/count-up.tsx';
import type { Recent } from '../../machine/types.ts';
import { ScanOrgLogo } from '../../platform/scan-branding.tsx';
import { ariaKeys, keyLabel } from '../keys.ts';
import { initialsOf } from '../lists/person-avatar.tsx';
import { OpBadgeIn } from '../marks/op-marks.tsx';
import { bandOf } from '../record/record-model.ts';
import { Kbd } from './command-field.tsx';
import { useCurrentInputMode } from './input-mode.ts';
import { admitNames, inNowOf, type SessionChip } from './session-state.ts';

const T = OPERATOR_COPY.top;
const T_INPUT = OPERATOR_COPY.input;

export interface TopUndo {
  run: () => void;
  what: string;
}

/** The newest scan's Undo, while it can be undone: the same one as Cmd+Z. */
export function undoOf(op: {
  undoable: boolean;
  state: { recent: Recent[] };
  undo: (scanId: string) => void;
}): TopUndo | null {
  const last = op.state.recent[0];
  if (!op.undoable || !last?.scanId) return null;
  const scanId = last.scanId;
  const who = last.outcome.display?.identity.holder ?? last.outcome.card?.title ?? '';
  const did = bandOf(last.outcome, 'scan', { now: Date.now(), desk: false })?.title ?? '';
  const what = [did, who].filter(Boolean).join(' ');
  return { run: () => op.undo(scanId), what };
}

/**
 * The last scan's Undo, one tap in the top bar in both modes: in compact the band's Undo can sit
 * behind the list. Keys mode shows the shortcut on it.
 */
function UndoPill({ undo, keys }: { undo: TopUndo; keys: boolean }) {
  return (
    <button
      type="button"
      className="op-top-undo"
      data-testid="op-top-undo"
      aria-label={T_INPUT.undoLastLabel.replace('{what}', undo.what).trim()}
      aria-keyshortcuts={keys ? ariaKeys('⌘Z') : undefined}
      onClick={undo.run}
    >
      <Undo2 aria-hidden /> {T_INPUT.undoLast}
      {keys ? <Kbd>{keyLabel('⌘Z')}</Kbd> : null}
    </button>
  );
}

/** `hideToday`: the device's own count chip already says Today, so the fallback would repeat it. */
function InNowChip({ counts, hideToday }: { counts: ScanCounts; hideToday: boolean }) {
  const now = inNowOf(counts);
  if (!now && hideToday) return null;
  if (!now)
    return (
      <span className="op-chip" data-testid="op-in-now">
        {T.today.replace('{n}', '')}
        <b>
          <CountUp value={counts.today} />
        </b>
      </span>
    );
  return (
    <span
      className="op-chip"
      data-testid="op-in-now"
      data-tone={now.ratio === 1 ? 'warn' : undefined}
    >
      <span className="op-chip-k">{T.inNow}</span>
      <b>
        <CountUp value={now.count} />
      </b>
      {now.capacity !== null ? (
        <>
          {T.of.replace('{n}', String(now.capacity))}
          <span className="op-meter" aria-hidden>
            <i style={{ inlineSize: `${Math.round((now.ratio ?? 0) * 100)}%` }} />
          </span>
        </>
      ) : null}
    </span>
  );
}

/** The session at a glance: its state, what it admits, the device's chips, the count, who is signed in. */
export function TopBar({
  session,
  chip,
  counts,
  logoUrl,
  modeLabel,
  chips,
  menu,
  testing,
  onStaff,
  rollCall,
  undo,
  modes,
}: {
  session: ScanSession;
  chip: SessionChip;
  counts: ScanCounts;
  logoUrl: string | null;
  modeLabel: string;
  chips: ReactNode;
  menu: ReactNode;
  testing: ReactNode;
  onStaff: () => void;
  /** A roll call is open: how far it is. */
  rollCall?: { done: number; total: number } | null | undefined;
  undo?: TopUndo | null | undefined;
  /** The Check in / Look up switch, when the session has one. */
  modes?: ReactNode;
}) {
  const touch = useCurrentInputMode() === 'touch';
  const org = session.scanner?.orgName ?? session.admin?.orgs[0]?.name ?? '';
  const name = session.workspace?.session.name ?? session.scanner?.name ?? 'Scan';
  const types = admitNames(session);
  const staff = session.staff;
  // Signed in with a badge read, not a PIN or Polaris ID.
  const badged = staff?.assurance
    ? BADGE_FACTORS.some((f) => f === staff.assurance?.via.factor)
    : false;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a header is only a landmark directly under body
    <div role="banner" className="op-top" aria-label={OPERATOR_COPY.landmark.banner}>
      <div className="op-org">
        <span className="op-org-tile" data-has-logo={logoUrl ? '' : undefined}>
          <ScanOrgLogo
            className="op-org-logo"
            src={logoUrl}
            name={org}
            fallback={initialsOf(org || name).slice(0, 1)}
          />
        </span>
        <div className="op-org-text">
          <h1 className="op-org-name">{name}</h1>
          <p className="op-org-sub">{[org, modeLabel].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <span className="op-sep" aria-hidden />
      {modes}
      {testing}
      <span className="op-chip op-chip-state" data-tone={chip.open ? 'open' : 'closed'}>
        <span className="op-dot" data-off={chip.open ? undefined : ''} aria-hidden />
        <span className="op-chip-text" title={chip.text}>
          {chip.open && chip.text !== T.openShort ? (
            <>
              <span className="op-chip-full">{chip.text}</span>
              <span className="op-chip-short" aria-hidden>
                {T.openShort}
              </span>
            </>
          ) : (
            chip.text
          )}
          {chip.sub ? <span className="op-chip-sub"> · {chip.sub}</span> : null}
        </span>
      </span>
      {types.length ? (
        <span className="op-chip op-admits" data-muted title={types.join(', ')}>
          <Layers aria-hidden />
          {T.admits}
          <b className="op-admits-names">{types.join(', ')}</b>
          <b className="op-admits-count">{plural(types.length, 'type')}</b>
        </span>
      ) : null}
      <div className="op-top-end">
        {rollCall ? (
          <span className="op-chip op-chip-roll" role="status">
            <Siren aria-hidden />
            {T.roll}
            <b>
              {T.rollOf
                .replace('{n}', String(rollCall.done))
                .replace('{total}', String(rollCall.total))}
            </b>
          </span>
        ) : null}
        {chips}
        {undo ? <UndoPill undo={undo} keys={!touch} /> : null}
        {rollCall ? null : <InNowChip counts={counts} hideToday={Boolean(chips)} />}
        {staff ? (
          <button type="button" className="op-staff" onClick={onStaff}>
            <span className="op-staff-av" aria-hidden>
              {initialsOf(staff.name)}
            </span>
            <span className="op-staff-name">{staff.name}</span>
            {badged ? <OpBadgeIn /> : null}
            <small>
              {staff.role === 'manager' ? 'Manager' : staff.role === 'desk' ? 'Desk' : 'Door'}
            </small>
          </button>
        ) : null}
        {menu}
      </div>
    </div>
  );
}
