/** The stop screens of the visual gallery (`?visual=1&surface=stage&kind=paused|ended|offline|unpaired`). */
import { PairView } from './boot/pair-view.tsx';
import { UI_COPY } from './ui/copy.ts';
import { ScanShell } from './ui/scan-shell.tsx';
import { Stage } from './ui/stage.tsx';

export const STAGE_KINDS = ['paused', 'ended', 'offline', 'unpaired'] as const;
export type StageCase = (typeof STAGE_KINDS)[number];

export function StageVisual({ kind }: { kind: StageCase }) {
  const card =
    kind === 'unpaired' ? (
      <PairView onPair={() => undefined} />
    ) : kind === 'offline' ? (
      <Stage
        kind="offline"
        title={UI_COPY.offline}
        line={UI_COPY.waiting}
        onRetry={() => undefined}
      />
    ) : kind === 'paused' ? (
      <Stage kind="paused" title={UI_COPY.paused} />
    ) : (
      <Stage kind="ended" title="Ended" />
    );
  return <ScanShell branding={{ accent: '#0f766e', logo: null }} cardMode="boot" card={card} />;
}
