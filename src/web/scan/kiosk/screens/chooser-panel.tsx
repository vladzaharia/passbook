import { Check, ChevronRight, UserCheck } from 'lucide-react';
import type { KioskView } from '../../../../shared/contracts/scan-kiosk.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import './kiosk-choose.css';
import { type Dispatch, fill, KioskButton } from './kiosk-chrome.tsx';
import { PanelShell } from './panel-shell.tsx';

type Row = NonNullable<KioskView['rows']>[number];

/** Not in the copy file yet: `group.nOfRoom`. */
const COUNT = '{n} of {room}';

const serial = (r: Row) => fill(KIOSK_COPY.findMe.serial, { last2: r.serialTail });

function Who({ row }: { row: Row }) {
  return (
    <>
      <span aria-hidden className="kpanel-avatar">
        <UserCheck />
      </span>
      <span className="kpanel-who">
        <strong>{row.firstName}</strong>
        <small>{serial(row)}</small>
      </span>
    </>
  );
}

/**
 * What the lookup or the code found: one match is a yes or no, several are a list to tap, and a
 * partial group is a few to tick. Only first names and the last two digits of a pass show; a
 * confirm sends the picked handles and nothing else.
 */
export function ChooserPanel({
  view,
  picked,
  dispatch,
}: {
  view: KioskView;
  picked: string[];
  dispatch: Dispatch;
}) {
  const rows = view.rows ?? [];
  const back = () => dispatch({ type: 'done' });
  const choose = (handle: string) => {
    dispatch({ type: 'pick', handle });
    dispatch({ type: 'confirm' });
  };
  if (view.screen === 'partial') {
    const room = view.room ?? 1;
    return (
      <PanelShell testId="kiosk-chooser" title={KIOSK_COPY.group.whoGoesIn} onBack={back}>
        <div className="kpanel-list" data-cols="2">
          {rows.map((r) => {
            const on = picked.includes(r.handle);
            return (
              <button
                key={r.handle}
                type="button"
                className="kpanel-row"
                data-pick=""
                aria-pressed={on}
                data-on={on ? '' : undefined}
                data-testid="kiosk-row"
                onClick={() => dispatch({ type: 'pick', handle: r.handle })}
              >
                <span aria-hidden className="kpanel-tick">
                  {on ? <Check /> : null}
                </span>
                <span className="kpanel-who">
                  <strong>{r.firstName}</strong>
                  <small>{serial(r)}</small>
                </span>
              </button>
            );
          })}
        </div>
        <p className="kpanel-count" aria-live="polite">
          {fill(COUNT, { n: String(picked.length), room: String(room) })}
        </p>
        <div className="kpanel-foot" data-solo="">
          <KioskButton
            full
            testId="kiosk-confirm"
            icon={<Check aria-hidden />}
            disabled={picked.length === 0}
            onClick={() => dispatch({ type: 'confirm' })}
          >
            {fill(KIOSK_COPY.group.checkInN, { n: String(picked.length) })}
          </KioskButton>
        </div>
      </PanelShell>
    );
  }
  const [only] = rows;
  if (rows.length === 1 && only)
    return (
      <PanelShell testId="kiosk-chooser" title={KIOSK_COPY.findMe.isThisYou} onBack={back}>
        <div className="kpanel-sure">
          <span aria-hidden className="kpanel-avatar" data-big="">
            {only.firstName.charAt(0).toUpperCase()}
          </span>
          <span className="kpanel-who">
            <strong>{only.firstName}</strong>
            <small>{serial(only)}</small>
          </span>
        </div>
        <div className="kpanel-pair">
          <KioskButton tone="quiet" testId="kiosk-not-me" onClick={back}>
            {KIOSK_COPY.findMe.notMe}
          </KioskButton>
          <KioskButton
            testId="kiosk-yes"
            icon={<Check aria-hidden />}
            onClick={() => choose(only.handle)}
          >
            {KIOSK_COPY.findMe.yes}
          </KioskButton>
        </div>
      </PanelShell>
    );
  return (
    <PanelShell testId="kiosk-chooser" title={KIOSK_COPY.findMe.who} onBack={back}>
      <div className="kpanel-list">
        {rows.map((r) => (
          <button
            key={r.handle}
            type="button"
            className="kpanel-row"
            data-testid="kiosk-row"
            onClick={() => choose(r.handle)}
          >
            <Who row={r} />
            <ChevronRight aria-hidden className="kpanel-chev" />
          </button>
        ))}
      </div>
    </PanelShell>
  );
}
