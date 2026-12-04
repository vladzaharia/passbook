import { LogIn } from 'lucide-react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { fullName } from '../reduce-walkin.ts';
import type { KioskScreen, KioskState } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';
import { PanelNote } from './panel-shell.tsx';
import type { WalkinSettings } from './walkin-panel.tsx';

type Walkin = Extract<KioskScreen, { s: 'walkin' }>;

function Row({
  label,
  value,
  to,
  dispatch,
  testId,
}: {
  label: string;
  value: string;
  to: number;
  dispatch: Dispatch;
  testId: string;
}) {
  return (
    <li className="kwalk-row">
      <span className="kwalk-row-label">{label}</span>
      <span className="kwalk-row-value">{value}</span>
      <button
        type="button"
        className="kpanel-link"
        data-testid={testId}
        aria-label={`${KIOSK_COPY.walkIn.edit} ${label}`}
        onClick={() => dispatch({ type: 'walkInJump', i: to })}
      >
        {KIOSK_COPY.walkIn.edit}
      </button>
    </li>
  );
}

/** Everything the guest entered, each row with Edit, and the one Check in that sends it. */
export function WalkinReview({
  state,
  screen,
  cfg,
  dispatch,
}: {
  state: KioskState;
  screen: Walkin;
  cfg: WalkinSettings;
  dispatch: Dispatch;
}) {
  const { draft, sending, failed } = screen;
  const d = draft.details;
  const org = state.config?.name ?? '';
  const online = state.net.online;
  const send = () => dispatch({ type: 'walkInGo', key: globalThis.crypto.randomUUID() });
  const news = cfg.fields.some((f) => f.key === 'news');
  return (
    <>
      <ul className="kwalk-rows" data-testid="kiosk-walkin-review">
        <Row
          label={KIOSK_COPY.walkIn.details}
          value={fullName(d)}
          to={0}
          dispatch={dispatch}
          testId="kiosk-walkin-edit-details"
        />
        <li className="kwalk-row kwalk-row-sub">
          <span className="kwalk-row-value">{d.email}</span>
        </li>
        {d.phone ? (
          <li className="kwalk-row kwalk-row-sub">
            <span className="kwalk-row-value">{d.phone}</span>
          </li>
        ) : null}
        {d.company ? (
          <li className="kwalk-row kwalk-row-sub">
            <span className="kwalk-row-value">{d.company}</span>
          </li>
        ) : null}
        {draft.hostName ? (
          <li className="kwalk-row kwalk-row-sub">
            <span className="kwalk-row-label">{KIOSK_COPY.walkIn.visiting}</span>
            <span className="kwalk-row-value">{draft.hostName}</span>
          </li>
        ) : null}
        {cfg.agreements.map((a, n) => (
          <Row
            key={a.versionId}
            label={a.title}
            value={KIOSK_COPY.walkIn.signed}
            to={n + 1}
            dispatch={dispatch}
            testId={`kiosk-walkin-edit-${n + 1}`}
          />
        ))}
      </ul>
      {news ? (
        <label className="kwalk-check">
          <input
            type="checkbox"
            checked={d.news === true}
            data-testid="kiosk-walkin-news"
            onChange={(e) => dispatch({ type: 'walkInEdit', patch: { news: e.target.checked } })}
          />
          <span>{KIOSK_COPY.walkIn.news.replace('{org}', org)}</span>
        </label>
      ) : null}
      {failed || !online ? <PanelNote>{KIOSK_COPY.walkIn.retry}</PanelNote> : null}
      <div className="kpanel-foot" data-solo="">
        <KioskButton
          full
          testId="kiosk-walkin-go"
          icon={<LogIn aria-hidden />}
          disabled={sending || !online}
          onClick={send}
        >
          {KIOSK_COPY.walkIn.checkIn}
        </KioskButton>
      </div>
    </>
  );
}
