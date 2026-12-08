import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { fullName } from '../reduce-walkin.ts';
import type { KioskScreen } from '../types.ts';
import type { Dispatch } from './kiosk-chrome.tsx';
import { WalkinCheck } from './walkin-agreement.tsx';
import type { WalkinSettings } from './walkin-panel.tsx';

type Walkin = Extract<KioskScreen, { s: 'walkin' }>;

function Row({
  label,
  value,
  to,
  dispatch,
  testId,
  locked,
}: {
  label: string;
  value: string;
  to: number;
  dispatch: Dispatch;
  testId: string;
  locked: boolean;
}) {
  return (
    <li className="kwalk-row">
      <span className="kwalk-row-label">{label}</span>
      <span className="kwalk-row-value">{value}</span>
      {locked ? null : (
        <button
          type="button"
          className="kpanel-link"
          data-testid={testId}
          aria-label={`${KIOSK_COPY.walkIn.edit} ${label}`}
          onClick={() => dispatch({ type: 'walkInJump', i: to })}
        >
          {KIOSK_COPY.walkIn.edit}
        </button>
      )}
    </li>
  );
}

/** Everything the guest entered, each row with Edit, and the one Check in that sends it. */
export function WalkinReview({
  screen,
  cfg,
  orgName,
  dispatch,
}: {
  screen: Walkin;
  cfg: WalkinSettings;
  orgName: string;
  dispatch: Dispatch;
}) {
  const { draft } = screen;
  const d = draft.details;
  const news = cfg.fields.some((f) => f.key === 'news');
  return (
    <>
      <ul className="kwalk-rows" data-testid="kiosk-walkin-review">
        <Row
          label={KIOSK_COPY.walkIn.details}
          value={fullName(d)}
          to={0}
          dispatch={dispatch}
          locked={screen.failed}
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
            locked={screen.failed}
            testId={`kiosk-walkin-edit-${n + 1}`}
          />
        ))}
      </ul>
      {news ? (
        <WalkinCheck
          checked={d.news === true}
          testId="kiosk-walkin-news"
          disabled={screen.failed}
          onChange={(on) => dispatch({ type: 'walkInEdit', patch: { news: on } })}
        >
          {KIOSK_COPY.walkIn.news.replace('{org}', orgName)}
        </WalkinCheck>
      ) : null}
    </>
  );
}
