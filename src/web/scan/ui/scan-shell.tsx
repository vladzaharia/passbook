import type { CSSProperties, ReactNode } from 'react';
import type { ScanBranding } from '../../../shared/contracts/scan-session.ts';
import type { NativeScannerCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { scanBrandStyle } from '../platform/scan-branding.tsx';
import '../../styles/motion.css';
import '../display/display.css';
import '../display/display-rows.css';
import './scan.css';
import './scan-capsule.css';
import './scan-dock.css';
import './scan-dock-tail.css';
import './scan-duo.css';
import './scan-phone.css';
import './scan-landscape.css';
import './scan-sun.css';
import { duoDivision, panesOf } from '../platform/duo-division.ts';
import { type Tint, VerdictRing, VerdictWash } from '../result/verdict-ring.tsx';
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
  /** A tap on the tint outside the card (a handheld's verdict). */
  onTint?: () => void;
  /** Boot cards and the result card, in the card layer. */
  card?: ReactNode;
  /** `boot` centres the card; `result` pins it above the dock. */
  cardMode?: 'boot' | 'result';
  dock?: ReactNode;
  /** The buddy's seat (BU draws into it). */
  buddy?: ReactNode;
  capsule?: ReactNode;
  announcement?: Announcement | null;
}

/**
 * The scanner's layers in BF z-order: camera (0), scrim and washes (0), lock and reticle (4-6, in
 * the camera), a tucking card (9), dock (10), card (11), buddy (12), capsule (20), ring (40).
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
  onTint,
  card,
  cardMode = 'result',
  dock,
  buddy,
  capsule,
  announcement = null,
  branding,
}: ScanShellProps) {
  const style = {
    ...(surface === 'duo' ? duoStyle(layout) : {}),
    ...(scanBrandStyle(branding) ?? {}),
  };
  return (
    <main
      aria-label="Scanner"
      className="scan-shell"
      data-surface={surface}
      data-tint={tint}
      data-sun={look?.sun ? '' : undefined}
      data-hand={look?.leftHand ? 'left' : undefined}
      style={style}
      lang="en"
    >
      <div className="scan-layer scan-cam" data-testid="scan-camera">
        {camera}
      </div>
      <VerdictWash tint={tint} onDismiss={onTint} />
      <div className="scan-layer scan-card-layer" data-mode={cardMode}>
        {card}
      </div>
      {dock}
      <div aria-hidden className="scan-buddy-seat">
        {buddy}
      </div>
      {capsule}
      {sidebar}
      <VerdictRing tint={tint} />
      <LiveAnnouncer message={announcement} />
    </main>
  );
}
