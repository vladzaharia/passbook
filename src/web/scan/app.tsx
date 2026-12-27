import type { ReactNode } from 'react';
import type { ScanBranding } from '../../shared/contracts/scan-session.ts';
import type { NativeScannerCapabilities } from '../../shared/contracts/scanning-sessions.ts';
import { type BlockKind, BlockPanel } from './boot/block-panel.tsx';
import { PairConfirm } from './boot/pair-confirm.tsx';
import { PairView } from './boot/pair-view.tsx';
import type { Tint } from './result/result-frame.tsx';
import { Capsule, type CapsuleState } from './ui/capsule.tsx';
import { InputBar } from './ui/input-bar.tsx';
import { LastScanStrip, type StripEntry } from './ui/last-scan-strip.tsx';
import type { Announcement } from './ui/live-announcer.tsx';
import type { ScanMode } from './ui/mode-toggle.tsx';
import { ScanShell, type ScanShellProps } from './ui/scan-shell.tsx';
import { StartPanel, type StartPanelProps } from './ui/start-panel.tsx';

/** What the boot flow shows before the loop. The machine's `block` and the session decide it. */
export type BootScreen =
  | { s: 'pair'; error?: string | null; busy?: boolean }
  | {
      s: 'confirm';
      sessionName?: string | null;
      scannerName: string;
      orgName: string;
      mode?: 'test' | 'live';
      error?: string | null;
      busy?: boolean;
    }
  | { s: 'block'; kind: BlockKind }
  | ({ s: 'start' } & Omit<StartPanelProps, 'onStart' | 'onDirection'>)
  | { s: 'loop' };

export interface ScanAppViewProps {
  screen: BootScreen;
  /** Present once the device is paired. */
  capsule?: {
    name: string;
    staff?: string | null;
    state: CapsuleState;
    compact?: boolean;
    mode?: string;
    /** Look up is on. */
    look?: boolean;
    direction?: string;
    chips?: ReactNode;
    menu?: ReactNode;
    onTitle?: () => void;
    logoUrl?: string | null;
    orgName?: string;
  } | null;
  strip?: StripEntry | null;
  /** The result's actions: Done, Let in, approval, group, assign, Undo, Recent. */
  actions?: ReactNode;
  /** The input bar's left side: camera, NFC, type, reader. */
  controls?: ReactNode;
  /** The input bar's right side: torch, direction, Accepted passes, Who's in. */
  extras?: ReactNode;
  /** Call manager button and tab, handheld only. */
  callManager?: ReactNode;
  /** The bar's Check in / Look up toggle; it shows when `canIdentify`. */
  modeToggle?: { mode: ScanMode; onMode: (mode: ScanMode) => void; canIdentify: boolean };
  camera?: ReactNode;
  surface?: 'phone' | 'operator' | 'duo';
  branding?: ScanBranding | null;
  layout?: NativeScannerCapabilities['layout'];
  sidebar?: ReactNode;
  card?: ReactNode;
  buddy?: ReactNode;
  tint?: Tint;
  /** A handheld's own look: sunlight mode, and the thumb row mirrored. */
  look?: ScanShellProps['look'];
  /** Pane extras on wide screens: recent scans, and the phone-heat card. */
  paneRecent?: ScanShellProps['recent'];
  thermal?: ScanShellProps['thermal'];
  /** A swipe down on the result sheet retracts the verdict. */
  onRetract?: () => void;
  tintKey?: string | number | undefined;
  announcement?: Announcement | null;
  on?: {
    pair?: (code: string) => void;
    scanPairingCode?: () => void;
    confirm?: () => void;
    cancelConfirm?: () => void;
    start?: () => void;
    direction?: (d: 'in' | 'out') => void;
    blockAction?: () => void;
    openRecent?: () => void;
    undo?: () => void;
    /** The queue line's View: This shift, scrolled to what is waiting. */
    viewQueue?: () => void;
  };
}

/**
 * The scanner's view: the shell with a boot card, Start, or the loop. It holds no state. Stream
 * CC's controller feeds it from the machine and the session; tests feed it from fixtures.
 */
export function ScanAppView({
  screen,
  capsule,
  strip = null,
  actions,
  controls,
  extras,
  callManager,
  modeToggle,
  camera,
  surface,
  layout,
  sidebar,
  card,
  buddy,
  tint = 'none',
  look,
  paneRecent,
  thermal,
  onRetract,
  tintKey,
  announcement = null,
  branding,
  on = {},
}: ScanAppViewProps) {
  const noop = () => undefined;
  let body: ReactNode = card;
  if (screen.s === 'pair') {
    body = (
      <PairView
        onPair={on.pair ?? noop}
        {...(on.scanPairingCode ? { onScan: on.scanPairingCode } : {})}
        error={screen.error ?? null}
        busy={screen.busy ?? false}
      />
    );
  } else if (screen.s === 'confirm') {
    body = (
      <PairConfirm
        scannerName={screen.scannerName}
        sessionName={screen.sessionName}
        orgName={screen.orgName}
        {...(screen.mode ? { mode: screen.mode } : {})}
        error={screen.error ?? null}
        busy={screen.busy ?? false}
        onPair={on.confirm ?? noop}
        onCancel={on.cancelConfirm ?? noop}
      />
    );
  } else if (screen.s === 'block') {
    body = <BlockPanel kind={screen.kind} onAction={on.blockAction ?? noop} />;
  } else if (screen.s === 'start') {
    const { s: _s, ...rest } = screen;
    body = <StartPanel {...rest} onStart={on.start ?? noop} onDirection={on.direction ?? noop} />;
  }
  // A verdict, tag or boot card brings its own h1; an idle screen is named once, for screen readers.
  if (screen.s === 'loop' && !card)
    body = <h1 className="sr-only">{capsule?.name || 'Scanner'}</h1>;
  const showDock = screen.s === 'start' || screen.s === 'loop';
  return (
    <ScanShell
      surface={surface}
      branding={branding}
      layout={layout}
      sidebar={screen.s === 'loop' ? sidebar : null}
      camera={screen.s === 'loop' ? camera : null}
      tint={tint}
      look={look}
      {...(paneRecent ? { recent: paneRecent } : {})}
      thermal={thermal}
      tintKey={tintKey}
      {...(onRetract ? { onRetract } : {})}
      cardMode={screen.s === 'loop' ? 'result' : 'boot'}
      card={body}
      sheet={Boolean(card)}
      dock={
        showDock ? (
          <InputBar
            controls={controls}
            extras={extras}
            callManager={callManager}
            {...modeToggle}
            inert={capsule?.state === 'keying'}
          />
        ) : null
      }
      actions={showDock ? actions : null}
      tray={
        showDock && !card && (strip?.view || strip?.undoable) ? (
          <LastScanStrip
            entry={strip}
            {...(on.openRecent ? { onOpen: on.openRecent } : {})}
            {...(on.undo ? { onUndo: on.undo } : {})}
            {...(on.viewQueue ? { onView: on.viewQueue } : {})}
          />
        ) : null
      }
      buddy={buddy}
      capsule={
        capsule && (screen.s === 'start' || screen.s === 'loop') ? (
          <Capsule
            name={capsule.name}
            logoUrl={capsule.logoUrl ?? null}
            orgName={capsule.orgName ?? ''}
            staff={capsule.staff ?? null}
            state={capsule.state}
            compact={capsule.compact ?? false}
            {...(capsule.mode ? { mode: capsule.mode } : {})}
            look={capsule.look ?? false}
            {...(capsule.direction ? { direction: capsule.direction } : {})}
            chips={capsule.chips}
            menu={capsule.menu}
            {...(capsule.onTitle ? { onTitle: capsule.onTitle } : {})}
          />
        ) : null
      }
      announcement={announcement}
    />
  );
}
