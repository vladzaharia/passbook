import { BellRing, IdCard, LifeBuoy, Moon, Pause } from 'lucide-react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import {
  type Brand,
  type Dispatch,
  KioskBrand,
  KioskBuddy,
  KioskButton,
  REFUSED_HOLD,
} from './kiosk-chrome.tsx';
import { KioskPictogram } from './kiosk-pictogram.tsx';
import type { KioskPanels } from './panels.ts';

/** The desk drawing, only on slates whose words send the guest to the desk. */
function Desk() {
  return <KioskPictogram name="desk" />;
}

export type SlateKind = 'refused' | 'locked' | 'closed' | 'paused' | 'offline';

/** See the desk, locked and Back soon stand neutral; slate is for closed and offline only. */
const NEUTRAL: ReadonlySet<SlateKind> = new Set(['refused', 'locked', 'paused']);

const LOOK = {
  refused: { Icon: BellRing, buddy: 'review' },
  locked: { Icon: BellRing, buddy: 'review' },
  closed: { Icon: Moon, buddy: 'undone' },
  paused: { Icon: Pause, buddy: 'sleep' },
  offline: { Icon: Desk, buddy: 'review' },
} as const;

/**
 * Every refusal, closed, paused and offline share this card: slate, one title, no reason and no
 * name. Refusals offer help and Done; offline offers help; the rest
 * stand alone.
 */
export function SlateCard({
  kind,
  title,
  brand,
  dispatch,
  panels,
  note,
  onAsk,
}: {
  kind: SlateKind;
  title: string;
  brand: Brand;
  dispatch: Dispatch;
  panels: KioskPanels;
  /** One line under the title, such as when a closed kiosk opens. */
  note?: string | null | undefined;
  /** Asks staff to approve the pass that was just refused (K-D18). */
  onAsk?: (() => unknown) | undefined;
}) {
  const { Icon, buddy } = LOOK[kind];
  const locked = kind === 'locked';
  const refused = kind === 'refused' || locked || kind === 'offline';
  const help = panels.help ? (
    <KioskButton
      full
      tone={locked ? 'primary' : 'quiet'}
      onClick={() => dispatch({ type: 'open', to: 'help' })}
      testId="kiosk-help"
    >
      <LifeBuoy aria-hidden />
      {KIOSK_COPY.home.help}
    </KioskButton>
  ) : null;
  const ask = onAsk ? (
    <KioskButton full tone="primary" onClick={() => void onAsk()} testId="kiosk-ask-approval">
      {KIOSK_COPY.help.ask}
    </KioskButton>
  ) : null;
  const heading = (
    <>
      {refused ? (
        <p className="cstage-eyebrow kview-eyebrow" aria-hidden>
          &nbsp;
        </p>
      ) : null}
      <h1 className="kview-title">{title}</h1>
      {note ? <p className="kview-sub">{note}</p> : null}
    </>
  );
  return (
    <main
      className="kview kiosk-slate"
      data-testid="kiosk-slate"
      data-kiosk-screen={kind}
      data-signal={NEUTRAL.has(kind) ? 'neutral' : 'slate'}
      data-calm={refused ? undefined : ''}
    >
      <KioskBrand brand={brand} />
      {refused ? (
        <div className="kview-head" data-keep="words">
          {heading}
        </div>
      ) : null}
      <section aria-live="polite" className="kview-stage">
        {refused ? (
          <div className="kview-carry">
            <KioskBuddy status={buddy} />
            <span className="kview-badge" aria-hidden>
              <Icon strokeWidth={2.5} />
            </span>
          </div>
        ) : (
          <>
            <span className="kview-badge" aria-hidden>
              <Icon strokeWidth={2.5} />
            </span>
            <KioskBuddy status={buddy} />
          </>
        )}
        {refused ? null : (
          <div className="kview-head" data-keep="words">
            {heading}
          </div>
        )}
      </section>
      {kind === 'refused' ? <IdCard className="kview-corner" aria-hidden /> : null}
      {refused && (help || ask || kind !== 'offline') ? (
        <div className="kview-actions" data-pair data-keep="actions">
          {ask}
          {help}
          {kind === 'offline' ? null : (
            <KioskButton
              full
              tone="quiet"
              hold={REFUSED_HOLD}
              onClick={() => dispatch({ type: 'done' })}
              testId="kiosk-done"
            >
              {KIOSK_COPY.handoff.done}
            </KioskButton>
          )}
        </div>
      ) : null}
    </main>
  );
}
