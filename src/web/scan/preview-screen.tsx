import { type ComponentProps, type ReactNode, useState } from 'react';
import type { ScanCard } from '../../shared/contracts/scan.ts';
import type { ScanBranding, ScanSession } from '../../shared/contracts/scan-session.ts';
import { SCAN_COPY } from '../../shared/copy/scan.ts';
import { prefersReducedMotion } from '../lib/motion.ts';
import { Buddy } from '../ui/art/buddy.tsx';
import type { PreviewStep } from '../ui/settings/types.ts';
import type { ScanApi } from './api/scan-api.ts';
import { ScanAppView, type ScanAppViewProps } from './app.tsx';
import type { ShownDirection } from './machine/direction-view.ts';
import { initialState } from './machine/initial-state.ts';
import { moodOf } from './machine/present.ts';
import { staticStore } from './machine/static-store.ts';
import type { Recent, ScanOutcome } from './machine/types.ts';
import { ScanStoreContext } from './machine/use-scan-machine.ts';
import { OperatorPanel } from './operator/operator-panel.tsx';
import { duoPosture } from './platform/duo-division.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { scanBrandLogoUrl } from './platform/scan-branding.tsx';
import { useNativeCapabilities } from './platform/use-native-capabilities.ts';
import type { Tint } from './result/result-frame.tsx';
import { SheetActions } from './result/sheet-actions.tsx';
import { VerdictCard } from './result/verdict-card.tsx';
import type { DockApproval } from './ui/approval-dock.tsx';
import { BarControls } from './ui/bar-controls.tsx';
import { BarExtras } from './ui/bar-extras.tsx';
import { CheckingSlot } from './ui/checking/checking-slot.tsx';
import { barControlsOf } from './ui/input-controls.ts';
import type { StripEntry } from './ui/last-scan-strip.tsx';
import { RecentList } from './ui/recent-scans.tsx';
import './visual-gallery.css';

const DEMO_BRANDING: ScanBranding = {
  accent: '#0f766e',
  logo: { sha: 'a'.repeat(64), w: 480, h: 150 },
};
const STRIP: StripEntry = { kind: 'ok', title: 'Taylor Chen', meta: '6:42 PM', undoable: true };

function useStaticStore(recent: Recent[], at: number) {
  const [store] = useState(() => {
    const state = { ...initialState(at), recent };
    return staticStore(state, at);
  });
  return store;
}

export interface ScanPreviewScreenProps {
  /** None: the door is ready for the next code. */
  outcome: ScanOutcome | null;
  /**
   * The preview pane's step: `idle` is the ready screen, `scan` the Checking slot, `verdict` the
   * outcome. Absent: the props as given. Under reduced motion the card is up and still.
   */
  step?: PreviewStep;
  /** The read is out and the verdict is not back: the card slot shows the Checking pass indicator */
  checking?: boolean;
  /** The camera layer; a plain stage when absent. */
  camera?: ReactNode;
  /** The way the scanner reads, for the dock button and the state line. */
  direction?: { value: ShownDirection; onCycle?: () => void };
  /** `phone` is the door and iPad layout; `operator` adds the desk's sidebar. */
  surface?: 'phone' | 'operator';
  phase?: 'up' | 'rising';
  orgName?: string;
  scannerName?: string;
  /** The org's accent and logo, as the scanner's session carries them. */
  branding?: ScanBranding | null;
  /** Where the logo is served for this viewer; the scanner's own URL when absent. */
  logoUrl?: string | null;
  onPass?: (card: ScanCard | null, outcome: ScanOutcome) => void;
  /** The desk card's Add photo, as a device that may add photos would show it. */
  addPhoto?: ScanApi;
  /** The capsule's state and chips, for screens that show the connection. */
  capsuleState?: 'scanning' | 'offline';
  chips?: ReactNode;
  /** The dock strip; the demo's last scan when absent. */
  strip?: StripEntry | null;
  /** `glance` is the handheld's card; the designer's phone preview keeps the full card. */
  density?: 'full' | 'glance';
  /** The capsule's menu trigger. */
  menu?: ReactNode;
  /** A tap on the tint outside the card. */
  onRetract?: () => void;
  /** The verdict wash and ring; none when absent. */
  tint?: Tint;
  /** The clock "12 min ago" reads from; now when absent. */
  clock?: number;
  /** The device's recent scans, for the pass sheet's Recent tab. */
  recent?: Recent[];
  /** The phone-heat state, shown in the wide pane. */
  thermal?: ScanAppViewProps['thermal'];
  /** Sunlight mode and the mirrored thumb row, as a handheld's device settings set them. */
  look?: ScanAppViewProps['look'];
  /** A handheld's Manager PIN: the dock offers the tray for a `needs_approval` hold. */
  approval?: DockApproval;
  /** The console card's Manager PIN and Ask a manager. */
  desk?: ComponentProps<typeof VerdictCard>['desk'];
  /** The dock's Look up; the gallery opens its fixture lookup, a preview leaves it inert. */
  /** A Manager's PIN let this through: the sub names them. */
  approvedBy?: string;
  /** The input bar's left controls. */
  controls?: ReactNode;
  /** The Call manager button and tab. */
  callManager?: ReactNode;
  /** A card other than a verdict (a staff error card), docked in the same sheet. */
  card?: ReactNode;
  /** Rendered inside the scan store: sheets that read it. */
  children?: ReactNode;
}

function OperatorSidebar({
  outcome,
  orgName,
  runtime,
}: {
  outcome: ScanOutcome | null;
  orgName: string;
  runtime: ScanRuntime;
}) {
  const [api] = useState(
    () =>
      ({
        activity: async () => ({
          items: [
            {
              id: '01900000-0000-7000-8000-000000000002',
              at: Date.now(),
              deviceId: '01900000-0000-7000-8000-000000000001',
              deviceName: 'West entrance',
              passId: '01900000-0000-7000-8000-000000000001',
              title: `${outcome?.display?.identity.holder ?? 'Pass'} · accepted`,
              outcome: 'ok',
              direction: 'in',
            },
          ],
        }),
        lookup: async () => ({ items: [], more: false }),
      }) as unknown as ScanApi,
  );
  const [session] = useState(
    () =>
      ({
        principal: 'admin',
        state: 'ready',
        scanner: {
          orgName,
          settings: { lookup: true, flow: 'auto', roleWithoutSignIn: 'door' },
        },
        staff: null,
        staffList: null,
      }) as unknown as ScanSession,
  );
  return <OperatorPanel api={api} runtime={runtime} session={session} />;
}

/**
 * The scanner's loop screen fed one outcome: shell, capsule, camera, result card, buddy and dock,
 * with nothing live behind them. The visual gallery and the template designer's scan preview both
 * paint through it, so a screen cannot look different in the two.
 */
const noop = () => undefined;
const DEFAULT_BAR = barControlsOf({
  hasCamera: true,
  camera: 'live',
  nfc: { enabled: true, device: 'continuous' },
  reader: { paired: true },
  type: true,
});
/** The bar every preview shows unless it names its own. */
function DefaultControls() {
  return (
    <BarControls
      controls={DEFAULT_BAR}
      nfcOn
      onCamera={noop}
      onNfc={noop}
      onType={noop}
      onReader={noop}
    />
  );
}

export function ScanPreviewScreen({
  outcome: given,
  checking: givenChecking = false,
  step,
  camera,
  direction,
  surface = 'phone',
  phase: givenPhase = 'up',
  orgName = 'Northwind Live',
  scannerName = 'West entrance',
  branding = DEMO_BRANDING,
  logoUrl,
  onPass,
  addPhoto,
  capsuleState = 'scanning',
  chips,
  strip = STRIP,
  density = 'full',
  recent = [],
  tint = 'none',
  menu,
  onRetract,
  clock,
  approval,
  desk,
  approvedBy,
  look,
  controls,
  callManager,
  thermal,
  card,
  children,
}: ScanPreviewScreenProps) {
  const outcome = step === 'verdict' || step === undefined ? given : null;
  const checking = step === undefined ? givenChecking : step === 'scan';
  const phase = step !== undefined && prefersReducedMotion() ? 'up' : givenPhase;
  const store = useStaticStore(recent, clock ?? Date.now());
  const [runtime] = useState(
    () =>
      ({
        store,
        camera: { hasTorch: () => false, toggleTorch: async () => false },
      }) as unknown as ScanRuntime,
  );
  const layout = useNativeCapabilities()?.layout;
  const shown = duoPosture(layout) ? 'duo' : surface;
  const mood = moodOf(outcome?.kind ?? 'ready');
  return (
    <ScanStoreContext.Provider value={store}>
      <ScanAppView
        screen={{ s: 'loop' }}
        surface={shown}
        layout={layout}
        branding={branding}
        tint={tint}
        look={look}
        controls={controls ?? <DefaultControls />}
        extras={<BarExtras canTorch />}
        callManager={callManager}
        thermal={thermal}
        paneRecent={<RecentList onPick={() => undefined} />}
        {...(onRetract ? { onRetract } : {})}
        capsule={{
          name: scannerName,
          orgName,
          logoUrl: logoUrl !== undefined ? logoUrl : scanBrandLogoUrl(branding),
          state: capsuleState,
          ...(direction && !direction.onCycle
            ? { direction: SCAN_COPY.direction[direction.value] }
            : {}),
          ...(chips ? { chips } : {}),
          ...(menu ? { menu } : {}),
        }}
        camera={camera ?? <div className="scan-visual-camera" />}
        sidebar={
          shown !== 'phone' ? (
            <OperatorSidebar outcome={outcome} orgName={orgName} runtime={runtime} />
          ) : null
        }
        buddy={
          <Buddy scene="scan" size="xl-scan" mood={mood === 'neutral' ? 'flat' : mood} immediate />
        }
        strip={strip}
        actions={
          <SheetActions
            outcome={outcome}
            approval={approval}
            handheld={density === 'glance'}
            direction={direction}
          />
        }
        card={
          card ??
          (checking ? (
            <CheckingSlot />
          ) : outcome ? (
            <VerdictCard
              outcome={outcome}
              phase={phase}
              onPass={onPass}
              onGroup={() => undefined}
              addPhoto={addPhoto}
              density={density}
              approvedBy={approvedBy}
              {...(desk ? { desk } : {})}
              {...(clock ? { clock } : {})}
            />
          ) : null)
        }
      />
      {children}
    </ScanStoreContext.Provider>
  );
}
