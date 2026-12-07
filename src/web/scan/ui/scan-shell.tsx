import { type CSSProperties, type ReactNode, useRef } from 'react';
import type { ScanBranding } from '../../../shared/contracts/scan-session.ts';
import type { NativeScannerCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { scanBrandStyle } from '../platform/scan-branding.tsx';
import '../../styles/motion.css';
import '../display/display.css';
import '../display/display-rows.css';
import './scan.css';
import './scan-capsule.css';
import './scan-actions.css';
import './scan-dock-tail.css';
import './scan-duo.css';
import './scan-phone.css';
import './scan-landscape.css';
import './scan-sun.css';
import './scan-tokens.css';
// After scan-tokens.css: its :root reticle values must lose to the short overrides.
import './scan-short.css';
import { duoDivision, panesOf } from '../platform/duo-division.ts';
import { useWideLayout } from '../result/pane.ts';
import { ResultFrame, type Tint, useResultFrameSetting } from '../result/result-frame.tsx';
import { ResultPane } from '../result/result-pane.tsx';
import { ResultSheet } from '../result/result-sheet.tsx';
import { ThermalCard, type ThermalLevel } from '../result/thermal-card.tsx';
import { useScrollCue } from '../result/use-scroll-cue.ts';
import { SCAN_TIMING } from '../timing.ts';
import { type Announcement, LiveAnnouncer } from './live-announcer.tsx';

type DuoStyle = CSSProperties & Record<`--duo-${string}`, string>;

function duoStyle(layout?: NativeScannerCapabilities['layout']): DuoStyle {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  const division = duoDivision(layout);
  if (!division) return {};
  const [scan, operatorPane] = panesOf(division, width, height);
  return {
    '--duo-scan-left': `${scan.x}px`,
    '--duo-scan-top': `${scan.y}px`,
    '--duo-scan-width': `${Math.max(1, scan.width)}px`,
    '--duo-scan-height': `${Math.max(1, scan.height)}px`,
    '--duo-scan-bottom': `${Math.max(0, height - scan.y - scan.height)}px`,
    '--duo-operator-left': `${operatorPane.x}px`,
    '--duo-operator-top': `${operatorPane.y}px`,
    '--duo-operator-width': `${Math.max(1, operatorPane.width)}px`,
    '--duo-operator-height': `${Math.max(1, operatorPane.height)}px`,
    '--duo-operator-bottom': `${Math.max(0, height - operatorPane.y - operatorPane.height)}px`,
  };
}

export interface ScanShellProps {
  /** The camera feed, the reader stage or nothing; always behind the tint. */
  camera?: ReactNode;
  surface?: 'phone' | 'operator' | 'duo';
  layout?: NativeScannerCapabilities['layout'];
  branding?: ScanBranding | null;
  sidebar?: ReactNode;
  tint?: Tint;
  /** Sunlight mode paints the verdict as an opaque field; `leftHand` mirrors the thumb row. */
  look?: { sun: boolean; leftHand: boolean } | undefined;
  /** A swipe down on the result sheet: retract the verdict (only given when it may be dismissed). */
  onRetract?: () => void;
  /** Changes with each scan: a frame already up restarts. */
  tintKey?: string | number | undefined;
  /** Boot cards and the result card, in the card layer. */
  card?: ReactNode;
  /** `boot` centres the card; `result` pins it above the bar. */
  /** A boot card that docks at the bottom, in the check-in card's slot (errors on a scanner device). */
  cardDock?: boolean;
  cardMode?: 'boot' | 'result';
  /** A phone's result card is a sheet; false for the sr-only idle title. */
  sheet?: boolean;
  /** The input bar. */
  dock?: ReactNode;
  /** The result's actions: in the sheet on a phone, a tray over the bar elsewhere. */
  actions?: ReactNode;
  /** The last scan's strip, over the bar while no card is up (Undo, the queue line). */
  tray?: ReactNode;
  /** The buddy's seat (BU draws into it). */
  buddy?: ReactNode;
  capsule?: ReactNode;
  announcement?: Announcement | null;
  /** Wide screens: Recent, under the verdict in the result pane. */
  recent?: ReactNode;
  /** The phone is hot: a card in the pane, and the camera dims at `off`. Set from the shell's `thermalState` (never without a shell) or the gallery's `?thermal=`. */
  thermal?:
    | {
        level: ThermalLevel;
        onCameraOff?: () => void;
        onCameraOn?: () => void;
        onType?: () => void;
      }
    | undefined;
}

/**
 * The scanner's layers in BF z-order: camera (0), scrim and washes (0), lock and reticle (4-6, in
 * the camera), a tucking card (9), bar (10), card (11), buddy (12), capsule (20).
 * DOM order below is paint order; z-index settles the rest. Direction B lives in this shell, the
 * result, display, desk and buddy folders only.
 */
export function ScanShell({
  camera,
  surface = 'phone',
  layout,
  sidebar,
  tint = 'none',
  look,
  onRetract,
  tintKey,
  card,
  cardMode = 'result',
  cardDock = false,
  sheet = true,
  dock,
  actions,
  tray,
  buddy,
  capsule,
  announcement = null,
  branding,
  recent,
  thermal,
}: ScanShellProps) {
  const frameOn = useResultFrameSetting();
  const layer = useRef<HTMLDivElement>(null);
  useScrollCue(layer);
  // The thick frame is for scanner devices (handheld and tablet) only; desk and operator get a light wash.
  const phone = surface === 'phone';
  // From the console floor a scanner device shows the result in a side pane; desk, operator and duo keep their own layouts.
  const wide = useWideLayout() && phone && cardMode === 'result';
  const inSheet = !wide && phone && cardMode === 'result' && sheet && Boolean(card);
  const style = {
    '--sheet-in': `${SCAN_TIMING.CARD_RISE}ms`,
    '--sheet-out': `${SCAN_TIMING.CARD_TUCK}ms`,
    '--sheet-swap': `${SCAN_TIMING.CARD_SWAP_TUCK}ms`,
    ...(surface === 'duo' ? duoStyle(layout) : {}),
    ...(scanBrandStyle(branding) ?? {}),
  };
  return (
    <main
      aria-label="Scanner"
      className="scan-shell"
      data-surface={surface}
      data-tint={tint}
      data-wide={wide ? '' : undefined}
      data-thermal={thermal?.level}
      data-sun={look?.sun ? '' : undefined}
      data-hand={look?.leftHand ? 'left' : undefined}
      style={style}
      lang="en"
    >
      <div className="scan-layer scan-cam" data-testid="scan-camera">
        {camera}
      </div>
      <ResultFrame tint={tint} windowed={phone} frame={phone && frameOn} restartKey={tintKey} />
      <div
        ref={layer}
        className="scan-layer scan-card-layer"
        data-mode={cardMode}
        data-dock={cardMode === 'boot' && phone && cardDock ? '' : undefined}
      >
        {wide ? (
          <ResultPane
            recent={recent}
            note={
              thermal ? (
                <ThermalCard
                  level={thermal.level}
                  onCameraOff={thermal.onCameraOff}
                  onCameraOn={thermal.onCameraOn}
                  onType={thermal.onType}
                />
              ) : null
            }
          >
            {card}
          </ResultPane>
        ) : inSheet ? (
          <ResultSheet onRetract={onRetract} resetKey={tintKey} actions={actions}>
            {card}
          </ResultSheet>
        ) : (
          card
        )}
      </div>
      {inSheet ? null : (
        <div className="scan-actions-tray" data-testid="scan-actions-tray">
          <div className="scan-dock-row">{actions}</div>
          {tray}
        </div>
      )}
      {dock}
      <div aria-hidden className="scan-buddy-seat">
        {buddy}
      </div>
      {capsule}
      {sidebar}
      <LiveAnnouncer message={announcement} />
    </main>
  );
}
