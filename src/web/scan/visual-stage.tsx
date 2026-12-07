/** The stop screens of the visual gallery (`?visual=1&surface=stage&kind=paused|ended|offline|unpaired`). */

import { SCAN_COPY } from '../../shared/copy/scan.ts';
import { buttonVariants } from '../ui/button-variants.ts';
import { PairView } from './boot/pair-view.tsx';
import { ScanPreviewScreen } from './preview-screen.tsx';
import { UI_COPY } from './ui/copy.ts';
import { ScanErrorCard } from './ui/scan-error-card.tsx';
import { ScanShell } from './ui/scan-shell.tsx';
import { Stage } from './ui/stage.tsx';

export const STAGE_KINDS = [
  'paused',
  'ended',
  'offline',
  'error',
  'denied',
  'boot-offline',
  'unpaired',
] as const;
export type StageCase = (typeof STAGE_KINDS)[number];

/** Errors on a running scanner: the real loop screen (capsule, bar) with the card in the verdict's sheet. */
function LoopError({ kind }: { kind: 'offline' | 'error' | 'denied' }) {
  return (
    <ScanPreviewScreen
      outcome={null}
      strip={null}
      capsuleState={kind === 'offline' ? 'offline' : 'scanning'}
      card={
        kind === 'offline' ? (
          <ScanErrorCard slug="offline" onRetry={() => undefined} />
        ) : kind === 'error' ? (
          <ScanErrorCard slug="our-fault" requestId="01JH7K2M9Q4X" device="Door 2" />
        ) : (
          <ScanErrorCard slug="not-allowed" />
        )
      }
    />
  );
}

export function StageVisual({ kind }: { kind: StageCase }) {
  if (kind === 'offline' || kind === 'error' || kind === 'denied') return <LoopError kind={kind} />;
  const card =
    kind === 'unpaired' ? (
      <PairView onPair={() => undefined} />
    ) : kind === 'boot-offline' ? (
      <div className="scan-stage">
        <ScanErrorCard slug="offline" onRetry={() => undefined} />
      </div>
    ) : kind === 'paused' ? (
      <Stage kind="paused" title={UI_COPY.paused} line={UI_COPY.pausedBy} />
    ) : (
      <Stage
        kind="ended"
        title={SCAN_COPY.sessionEnded.title}
        line={SCAN_COPY.sessionEnded.line}
        action={
          <button className={buttonVariants()} type="button">
            {UI_COPY.chooseEvent}
          </button>
        }
      />
    );
  return (
    <ScanShell
      branding={{ accent: '#0f766e', logo: null }}
      cardMode="boot"
      cardDock={kind === 'boot-offline'}
      card={card}
    />
  );
}
